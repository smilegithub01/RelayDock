// Includes namespaced IDs, version tags and OpenCode's provider/model#variant.
// Never accept an option or a credential as a public model identifier.
export function isModelId(value: unknown, redact: (text: string) => string): value is string {
  return typeof value === 'string' && value.length <= 256 &&
    /^[a-zA-Z0-9][a-zA-Z0-9._/@:+-]*(?:#[a-zA-Z0-9][a-zA-Z0-9._+-]*)?$/.test(value) &&
    redact(value) === value
}
