import * as protoLoader from '@grpc/proto-loader';
import { API_PROTO, LOADER_OPTIONS } from '../telemetry/proto-loader';

interface EnumDescriptor {
  name?: string;
  value: { name: string; number: number }[];
}

/**
 * Value names of an enum in the vendored protos, for tests that pin code tables to the schema. Accepts a
 * top-level enum (`sc.game.telemetry.v1.GameState`) or one nested in a message
 * (`sc.game.telemetry.v1.GameEvent.GameEventType`), which proto-loader exposes only through its message.
 */
export function protoEnumNames(fullName: string): string[] {
  const definition = protoLoader.loadSync(API_PROTO, LOADER_OPTIONS);
  const topLevel = definition[fullName] as protoLoader.EnumTypeDefinition | undefined;
  if (topLevel && topLevel.format === 'Protocol Buffer 3 EnumDescriptorProto') {
    return (topLevel.type as EnumDescriptor).value.map((v) => v.name);
  }
  const dot = fullName.lastIndexOf('.');
  const parent = definition[fullName.slice(0, dot)] as protoLoader.MessageTypeDefinition<object, object> | undefined;
  const nested = (parent?.type as { enumType?: EnumDescriptor[] } | undefined)?.enumType?.find(
    (e) => e.name === fullName.slice(dot + 1),
  );
  if (!nested) throw new Error(`enum ${fullName} not found in ${API_PROTO}`);
  return nested.value.map((v) => v.name);
}
