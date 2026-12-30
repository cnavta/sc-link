import { emptyCounters, formatStatusLine } from './status-line';

describe('status line', () => {
  it('formats both states and every counter', () => {
    const line = formatStatusLine({
      telemetryState: 'streaming',
      gatewayState: 'ready',
      uptimeMs: 61_999,
      counters: {
        frames: 1200,
        eventsSeen: 7,
        derived: 4,
        relayed: 5,
        droppedByWhitelist: 1,
        mapErrors: 3,
        droppedAsResend: 1,
        droppedByBuffer: 0,
        gatewayErrors: 2,
      },
    });
    expect(line.msg).toBe(
      'status telemetry=streaming gateway=ready uptime=61s frames=1200 events=7 derived=4 relayed=5 ' +
        'dropped.whitelist=1 dropped.maperror=3 dropped.resend=1 dropped.buffer=0 gateway.errors=2',
    );
    expect(line.fields.status).toEqual({
      telemetry: 'streaming',
      gateway: 'ready',
      uptimeSec: 61,
      frames: 1200,
      eventsSeen: 7,
      derived: 4,
      relayed: 5,
      droppedByWhitelist: 1,
      mapErrors: 3,
      droppedAsResend: 1,
      droppedByBuffer: 0,
      gatewayErrors: 2,
    });
  });

  it('starts from zero counters', () => {
    expect(Object.values(emptyCounters()).every((v) => v === 0)).toBe(true);
    expect(formatStatusLine({ telemetryState: 'connecting', gatewayState: 'disconnected', uptimeMs: 0, counters: emptyCounters() }).msg).toContain('frames=0');
  });
});
