import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import * as protoLoader from '@grpc/proto-loader';
import { LOADER_OPTIONS, PROTO_DIR, loadTelemetryProto, stripSyntheticOneofs } from './proto-loader';

// The vendored SDK files must stay byte-identical to the SDK release recorded in proto/SOURCE.md, and the
// protos must load with the proto-loader options from technical-architecture 4.5.
const protoDir = PROTO_DIR;

function recordedHashes(): Array<{ file: string; sha256: string }> {
  const source = readFileSync(path.join(protoDir, 'SOURCE.md'), 'utf8');
  const rows = [...source.matchAll(/^\| `([^`]+)` \| `[^`]+` \| `([0-9a-f]{64})` \|$/gm)];
  return rows.map((m) => ({ file: m[1] as string, sha256: m[2] as string }));
}

describe('vendored SDK files (proto/)', () => {
  const hashes = recordedHashes();

  it('SOURCE.md lists both protos and the licence files', () => {
    expect(hashes.map((h) => h.file).sort()).toEqual(
      [
        'LICENSE',
        'LICENSES/LicenseRef-CIG-Assets.txt',
        'LICENSES/LicenseRef-StarCitizen-Developer-Terms.txt',
        'NOTICE',
        'sc/game/telemetry/v1/api.proto',
        'sc/game/telemetry/v1/types.proto',
      ].sort(),
    );
  });

  it.each(hashes)('$file matches its recorded SHA-256', ({ file, sha256 }) => {
    const actual = createHash('sha256').update(readFileSync(path.join(protoDir, file))).digest('hex');
    expect(actual).toBe(sha256);
  });

  it('api.proto loads and exposes GameTelemetryService.TelemetryStream as a server stream', () => {
    const def = protoLoader.loadSync('sc/game/telemetry/v1/api.proto', LOADER_OPTIONS);
    const service = def['sc.game.telemetry.v1.GameTelemetryService'] as protoLoader.ServiceDefinition;
    expect(service).toBeDefined();
    const rpc = service['TelemetryStream'] as protoLoader.MethodDefinition<object, object>;
    expect(rpc.path).toBe('/sc.game.telemetry.v1.GameTelemetryService/TelemetryStream');
    expect(rpc.requestStream).toBe(false);
    expect(rpc.responseStream).toBe(true);
    expect(def['sc.game.telemetry.v1.TelemetryStreamResponse']).toBeDefined();
  });

  it('types.proto loads on its own', () => {
    const def = protoLoader.loadSync('sc/game/telemetry/v1/types.proto', LOADER_OPTIONS);
    expect(Object.keys(def).some((k) => k.startsWith('sc.game.telemetry.v1.'))).toBe(true);
  });

  it('loadTelemetryProto exposes the service, a client constructor and frame (de)serializers', () => {
    const proto = loadTelemetryProto();
    expect(proto.streamPath).toBe('/sc.game.telemetry.v1.GameTelemetryService/TelemetryStream');
    expect(typeof proto.Client).toBe('function');
    expect(proto.service).toHaveProperty('TelemetryStream');
    expect(loadTelemetryProto()).toBe(proto);
    const frame = { header: { sequence: '9007199254740993', gameTimeUnixMs: '1767000000000' }, game: { state: 'GAME_STATE_IN_GAME' } };
    expect(proto.decodeFrame(proto.encodeFrame(frame))).toEqual(frame);
  });

  it('uses the technical-architecture 4.5 loader options with camelCase field names (P-5)', () => {
    expect(LOADER_OPTIONS).toMatchObject({ enums: String, longs: String, defaults: false, oneofs: true });
    expect(LOADER_OPTIONS.keepCase).toBeUndefined();
  });

  it('removes the synthetic oneof markers of proto3 optional fields (DEV-001)', () => {
    const proto = loadTelemetryProto();
    const frame = {
      header: { sequence: '1' },
      actor: { state: { trackedContract: { revision: 2, details: { title: 'Delivery' } }, location: { hierarchy: [] } } },
    };
    const decoded = proto.decodeFrame(proto.encodeFrame(frame));
    expect(JSON.stringify(decoded)).not.toMatch(/"_[a-zA-Z]+":/);
    expect(decoded.actor?.state?.trackedContract).toEqual({ revision: 2, details: { title: 'Delivery' } });
  });

  it('stripSyntheticOneofs keeps ordinary underscore keys and arrays', () => {
    expect(stripSyntheticOneofs({ _x: 'x', _y: 'other', list: [{ _z: 'z', a: 1 }] })).toEqual({ _y: 'other', list: [{ a: 1 }] });
  });
});
