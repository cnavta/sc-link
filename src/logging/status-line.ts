/**
 * Status line (technical-architecture 5.4): every 60 s at info, the telemetry and gateway states and the
 * counters since start. This module only formats it; src/app.ts runs the timer and logs a final line on stop.
 */
export interface StatusCounters {
  frames: number;
  eventsSeen: number;
  /** Events produced by the derived-event detectors (sprint-7-648e35), before the whitelist. */
  derived: number;
  relayed: number;
  droppedByWhitelist: number;
  /** Events dropped because mapping them failed (technical-architecture 5.2, sprint-4-903354 P-2). */
  mapErrors: number;
  droppedAsResend: number;
  droppedByBuffer: number;
  gatewayErrors: number;
}

export interface StatusSnapshot {
  telemetryState: string;
  gatewayState: string;
  counters: StatusCounters;
  uptimeMs: number;
}

export interface StatusLine {
  /** Human-readable message, e.g. "status telemetry=streaming gateway=ready relayed=3 ...". */
  msg: string;
  /** Structured fields for the JSON log line. */
  fields: { status: { telemetry: string; gateway: string; uptimeSec: number } & StatusCounters };
}

export function emptyCounters(): StatusCounters {
  return {
    frames: 0,
    eventsSeen: 0,
    derived: 0,
    relayed: 0,
    droppedByWhitelist: 0,
    mapErrors: 0,
    droppedAsResend: 0,
    droppedByBuffer: 0,
    gatewayErrors: 0,
  };
}

export function formatStatusLine(snapshot: StatusSnapshot): StatusLine {
  const c = snapshot.counters;
  const uptimeSec = Math.floor(snapshot.uptimeMs / 1000);
  const msg = [
    'status',
    `telemetry=${snapshot.telemetryState}`,
    `gateway=${snapshot.gatewayState}`,
    `uptime=${uptimeSec}s`,
    `frames=${c.frames}`,
    `events=${c.eventsSeen}`,
    `derived=${c.derived}`,
    `relayed=${c.relayed}`,
    `dropped.whitelist=${c.droppedByWhitelist}`,
    `dropped.maperror=${c.mapErrors}`,
    `dropped.resend=${c.droppedAsResend}`,
    `dropped.buffer=${c.droppedByBuffer}`,
    `gateway.errors=${c.gatewayErrors}`,
  ].join(' ');
  return {
    msg,
    fields: { status: { telemetry: snapshot.telemetryState, gateway: snapshot.gatewayState, uptimeSec, ...c } },
  };
}
