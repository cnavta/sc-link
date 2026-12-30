import type { Logger } from '../logging/logger';
import type { StatusCounters } from '../logging/status-line';
import type { GatewayRelay, RelayStateChange } from './gateway-client';
import type { GatewayState } from './gateway-state';

/**
 * Gateway relay observability (technical-architecture 5.3, 5.4): one line per real state change (an outage logs
 * once, not once per retry), each relayed event at `info` with its type and correlationId only, gateway errors at
 * `error`, inbound frames at `debug`, and the status-line counters. The token never reaches this module (and the
 * logger scrubs it anyway).
 */
export const GATEWAY_STATE_HINTS: Record<GatewayState, string> = {
  connecting: 'Connecting to the BitBrat api-gateway.',
  ready: 'Connected to the BitBrat api-gateway; relaying events.',
  waiting_for_gateway: 'BitBrat api-gateway unreachable or the connection dropped. Retrying with backoff; events are queued.',
  auth_failed:
    'BitBrat api-gateway rejected the token (HTTP 401): check BITBRAT_API_TOKEN against an api_tokens row. Retrying every 60 s; events are queued.',
  fatal:
    'The BitBrat token lacks the event:inject permission that SC_LINK_GATEWAY_MODE=inject needs: add it to the ' +
    'token in api_tokens.permissions, or set SC_LINK_GATEWAY_MODE=frame. Stopping.',
  stopped: 'Gateway relay stopped.',
};

export function attachRelayLogging(relay: GatewayRelay, logger: Logger, counters: StatusCounters): void {
  let lastReported: GatewayState | null = null;
  // Buffer drops: warn once per outage (until the next ready), debug after that.
  let dropWarned = false;

  relay.on('state', (change: RelayStateChange) => {
    const fields = {
      gateway: {
        state: change.to,
        from: change.from,
        ...(change.reason !== undefined ? { reason: change.reason } : {}),
        ...(change.waitMs !== undefined ? { retryInMs: change.waitMs } : {}),
        ...(change.exitCode !== undefined ? { exitCode: change.exitCode } : {}),
        queued: relay.queued,
      },
    };
    if (change.to === 'ready') dropWarned = false;
    const isRetryAttempt = change.to === 'connecting' && change.from !== null;
    if (isRetryAttempt || change.to === lastReported) {
      logger.debug(fields, `gateway state ${change.to}`);
      return;
    }
    lastReported = change.to;
    const msg = `gateway state ${change.to}: ${GATEWAY_STATE_HINTS[change.to]}`;
    if (change.to === 'auth_failed' || change.to === 'fatal') logger.error(fields, msg);
    else logger.info(fields, msg);
  });

  relay.on('ready', (ready) => {
    logger.debug({ gateway: { userId: ready.userId, permissions: ready.permissions } }, 'gateway connection.ready');
  });

  relay.on('sent', (event) => {
    counters.relayed += 1;
    logger.info({ event: { type: event.type, correlationId: event.id } }, 'event relayed');
  });

  relay.on('sendFailed', (event) => {
    logger.warn(
      { event: { type: event.type, correlationId: event.id }, error: event.error },
      'event lost: the socket failed while sending (at most once across a drop)',
    );
  });

  relay.on('dropped', (event) => {
    counters.droppedByBuffer += 1;
    const fields = { event: { type: event.type, correlationId: event.id }, droppedByBuffer: counters.droppedByBuffer };
    if (!dropWarned) {
      dropWarned = true;
      logger.warn(fields, 'event buffer full: dropping the oldest queued events (SC_LINK_BUFFER_SIZE)');
    } else {
      logger.debug(fields, 'event dropped: buffer full');
    }
  });

  relay.on('gatewayError', (report) => {
    counters.gatewayErrors += 1;
    const fields = {
      gateway: { message: report.message },
      ...(report.id !== undefined ? { event: { correlationId: report.id, ...(report.type ? { type: report.type } : {}) } } : {}),
    };
    if (report.matched) logger.error(fields, 'gateway rejected event (not retried)');
    else logger.warn(fields, 'gateway error not matching a sent event');
  });

  relay.on('inbound', (frame) => {
    logger.debug({ gateway: { inbound: frame.type ?? null, parsed: frame.parsed } }, 'gateway frame ignored');
  });
}
