/**
 * What a model is said to be beside its name. A family is the format of chat a model speaks, read from its template:
 * many models speak Qwen's (ChatML) without being Qwen — LFM2.5, Granite (Paul, 2026-12-04). A model of the family
 * shows its family; another shows the format and the architecture its header says.
 */
export function modelKind(
  family: string | null,
  architecture: string | null,
  families: Record<string, string>,
  format: (family: string, architecture: string) => string,
): string | null {
  if (!family) return null;
  const name = families[family] ?? family;
  if (!architecture || architecture.toLowerCase().startsWith(family)) return name;
  return format(name, architecture);
}
