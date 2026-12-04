/**
 * Who published a model file, as its place says: the organisation of a Hugging Face cache's repository
 * (`models--<org>--<name>`), else the folder above the model's own (LM Studio keeps `<publisher>/<model>/<file>`).
 * Shown beside two models of one name (Paul, 2026-12-04: LFM2.5-1.2B-Instruct listed twice, from two publishers).
 */
export function publisherOf(path: string): string | null {
  const parts = path.split(/[\\/]+/).filter(Boolean);
  const repo = parts.find((part) => part.startsWith('models--'));
  if (repo) return repo.split('--')[1] ?? null;
  const at = parts.length - 1;
  if (at >= 3 && /^\.?lmstudio$|^models$/i.test(parts[at - 3] ?? '')) return parts[at - 2] ?? null;
  return parts[at - 1] ?? null;
}
