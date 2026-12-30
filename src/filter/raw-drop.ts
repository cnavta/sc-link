import type { TelemetryFrame } from '../telemetry/frame-types';

/**
 * Raw section drop list (technical-architecture 4.2 A4, architecture.yaml `event-mapper`). `rawPayload.frame` is
 * the whole decoded frame minus the `SC_LINK_RAW_DROP` paths: dot-separated lowerCamelCase field paths
 * (`actor.state.uecBalance`), the same spelling as decoded frames (sprint-3-88b7f0 P-5).
 *
 * A path that doesn't exist in a frame is ignored (sub-frames come and go). Paths step through objects only; a
 * path that would go through an array is ignored too. The input frame is never changed, because every event in
 * a frame shares it.
 */
export function dropPaths(frame: TelemetryFrame, paths: readonly string[]): TelemetryFrame {
  const copy = structuredClone(frame);
  for (const path of paths) removePath(copy, path.split('.'));
  return copy;
}

function removePath(root: Record<string, unknown>, segments: string[]): void {
  let node: unknown = root;
  for (const segment of segments.slice(0, -1)) {
    if (!isPlainObject(node) || !Object.hasOwn(node, segment)) return;
    node = node[segment];
  }
  const last = segments[segments.length - 1] as string;
  if (isPlainObject(node) && Object.hasOwn(node, last)) delete node[last];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
