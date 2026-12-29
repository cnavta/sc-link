import { status } from '@grpc/grpc-js';
import type { StreamCallbacks, StreamFactory } from '../telemetry/telemetry-client';

/** A fake telemetry transport for unit tests: each opened call is recorded and driven by hand. */
export class FakeTelemetryTransport {
  readonly calls: Array<{ cb: StreamCallbacks; closed: boolean }> = [];

  readonly factory: StreamFactory = (cb) => {
    const call = { cb, closed: false };
    this.calls.push(call);
    return {
      close: () => {
        call.closed = true;
        // A real cancel reports CANCELLED; the client must ignore it.
        cb.onStatus(status.CANCELLED);
      },
    };
  };

  get last(): { cb: StreamCallbacks; closed: boolean } {
    const call = this.calls[this.calls.length - 1];
    if (!call) throw new Error('no call opened yet');
    return call;
  }

  get open(): number {
    return this.calls.filter((c) => !c.closed).length;
  }
}
