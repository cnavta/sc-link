import type { DestinationStream } from 'pino';

/** A pino destination that keeps every line in memory, for logger assertions in tests. */
export class CaptureStream implements DestinationStream {
  readonly lines: string[] = [];

  write(line: string): void {
    this.lines.push(line);
  }

  get text(): string {
    return this.lines.join('');
  }

  records(): Array<Record<string, unknown>> {
    return this.lines.map((l) => JSON.parse(l) as Record<string, unknown>);
  }
}
