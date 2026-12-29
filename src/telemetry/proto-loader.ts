import path from 'node:path';
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import type { TelemetryFrame } from './frame-types';

/** Vendored SDK protos (proto/, sc-5.0.5). Same relative path from src/telemetry and dist/telemetry. */
export const PROTO_DIR = path.resolve(__dirname, '..', '..', 'proto');
export const API_PROTO = 'sc/game/telemetry/v1/api.proto';
export const SERVICE_NAME = 'sc.game.telemetry.v1.GameTelemetryService';
export const STREAM_METHOD = 'TelemetryStream';

/**
 * proto-loader options (technical-architecture 4.5). `keepCase` stays at its default (false), so decoded
 * fields are lowerCamelCase, the proto3 JSON convention (sprint-3-88b7f0 P-5).
 */
export const LOADER_OPTIONS: protoLoader.Options = {
  enums: String,
  longs: String,
  defaults: false,
  oneofs: true,
  includeDirs: [PROTO_DIR],
};

type StreamMethod = protoLoader.MethodDefinition<Record<string, never>, TelemetryFrame>;

export interface TelemetryProto {
  /** Service definition, for a grpc-js server (the mock) or client. */
  service: grpc.ServiceDefinition;
  /** grpc-js client constructor for GameTelemetryService. */
  Client: grpc.ServiceClientConstructor;
  /** `/sc.game.telemetry.v1.GameTelemetryService/TelemetryStream`. */
  streamPath: string;
  /** Encode a frame object (proto-JSON, camelCase) to wire bytes. */
  encodeFrame(frame: TelemetryFrame): Buffer;
  /** Decode wire bytes to a frame object with the loader options above. */
  decodeFrame(bytes: Buffer): TelemetryFrame;
}

let cached: TelemetryProto | undefined;

/** Loads api.proto once per process (it's parsed at runtime, no codegen: a game patch is a file drop). */
export function loadTelemetryProto(): TelemetryProto {
  if (cached) return cached;
  const definition = protoLoader.loadSync(API_PROTO, LOADER_OPTIONS);
  const service = definition[SERVICE_NAME] as protoLoader.ServiceDefinition;
  const method = service[STREAM_METHOD] as StreamMethod;
  const pkg = grpc.loadPackageDefinition(definition);
  const Client = SERVICE_NAME.split('.').reduce<unknown>(
    (node, key) => (node as Record<string, unknown>)[key],
    pkg,
  ) as grpc.ServiceClientConstructor;
  cached = {
    service: service as unknown as grpc.ServiceDefinition,
    Client,
    streamPath: method.path,
    encodeFrame: (frame) => method.responseSerialize(frame),
    decodeFrame: (bytes) => method.responseDeserialize(bytes),
  };
  return cached;
}
