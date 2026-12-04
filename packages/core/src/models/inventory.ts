/**
 * GGUF model inventory — the model is NOT a backend parameter: it's a
 * property of the conversation, chosen from this inventory. Scans known
 * locations (LM Studio, Hugging Face cache) + custom directories; deep
 * opt-in disk scanning will come later (v1 plan).
 */

import { readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';

export type ModelSource = 'bonaparte' | 'lmstudio' | 'hf-cache' | 'custom' | 'manual';

export interface DiscoveredModel {
  /** Absolute path of the .gguf file. */
  path: string;
  /** Readable name (filename without extension). */
  name: string;
  sizeBytes: number;
  modifiedAt: string;
  source: ModelSource;
}

export interface ScanRoot {
  dir: string;
  source: ModelSource;
}

/** Known locations, depending on the platform (absent ones are ignored when scanning). */
/**
 * Where models are looked for. `BONAPARTE_MODEL_DIRS` (folders separated by
 * the platform's path delimiter) replaces the known locations: folders of
 * one's own — and a test that does not depend on the machine's models.
 */
export function defaultScanRoots(
  env: Record<string, string | undefined> = process.env,
  home: string = homedir(),
): ScanRoot[] {
  const custom = env['BONAPARTE_MODEL_DIRS'];
  if (custom) {
    return custom
      .split(delimiter)
      .filter((dir) => dir.trim() !== '')
      .map((dir) => ({ dir, source: 'custom' as const }));
  }
  return [
    { dir: join(home, '.lmstudio', 'models'), source: 'lmstudio' },
    { dir: join(home, '.cache', 'lm-studio', 'models'), source: 'lmstudio' },
    // Where the Hugging Face tools put their cache, unless HF_HOME moved it.
    { dir: env['HF_HOME'] || join(home, '.cache', 'huggingface'), source: 'hf-cache' },
  ];
}

export interface ScanOptions {
  /** Max recursion depth (default 4). */
  maxDepth?: number;
  /** Stops the walk: what was found so far is returned. */
  signal?: AbortSignal;
  /** A folder not to enter, by its name. */
  skip?: (name: string) => boolean;
  /** Told of each folder entered: how far a long search went. */
  onDirectory?: (dir: string) => void;
}

export async function scanModels(
  roots: ScanRoot[],
  options: ScanOptions = {},
): Promise<DiscoveredModel[]> {
  const maxDepth = options.maxDepth ?? 4;
  const byPath = new Map<string, DiscoveredModel>();

  async function walk(dir: string, source: ModelSource, depth: number): Promise<void> {
    if (options.signal?.aborted) return;
    options.onDirectory?.(dir);
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return; // root absent or unreadable: ignored
    }
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (depth < maxDepth && !options.skip?.(entry.name)) await walk(path, source, depth + 1);
        continue;
      }
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.gguf')) continue;
      // A multimodal projector ("mmproj-…") is not a model on its own: loading
      // it crashes the server. llama.cpp names it so; we never offer it.
      if (/(^|[-_. ])mmproj([-_. ]|$)/i.test(entry.name)) continue;
      const resolved = resolve(path);
      if (byPath.has(resolved)) continue;
      try {
        const stats = await stat(resolved);
        byPath.set(resolved, {
          path: resolved,
          name: entry.name.replace(/\.gguf$/i, ''),
          sizeBytes: stats.size,
          modifiedAt: stats.mtime.toISOString(),
          source,
        });
      } catch {
        // file disappeared between readdir and stat: ignored
      }
    }
  }

  for (const root of roots) {
    await walk(root.dir, root.source, 0);
  }

  return joinSplitParts([...byPath.values()]).sort((a, b) => a.name.localeCompare(b.name));
}

/** A part of a model split by llama.cpp's gguf-split: `<name>-00001-of-00003.gguf`. */
const SPLIT_PART = /^(.*)-(\d{5})-of-(\d{5})$/;

/**
 * A model split in parts is one model: its first part — the one llama.cpp is given, the rest read beside it —, named
 * without the part, the size of all of them. One whose parts are not all there is not offered: it would not load
 * (Paul, 2026-12-04: the second part showed as a file whose header « ne se lit pas »).
 */
function joinSplitParts(models: DiscoveredModel[]): DiscoveredModel[] {
  const kept: DiscoveredModel[] = [];
  const splits = new Map<string, { parts: Map<number, DiscoveredModel>; total: number; name: string }>();
  for (const model of models) {
    const part = SPLIT_PART.exec(model.name);
    if (!part) {
      kept.push(model);
      continue;
    }
    const [, name, index, total] = part as unknown as [string, string, string, string];
    const key = `${dirname(model.path)}\u0000${name}\u0000${total}`;
    const split = splits.get(key) ?? { parts: new Map(), total: Number(total), name };
    split.parts.set(Number(index), model);
    splits.set(key, split);
  }
  for (const split of splits.values()) {
    const first = split.parts.get(1);
    if (!first || split.parts.size !== split.total) continue;
    const sizeBytes = [...split.parts.values()].reduce((sum, part) => sum + part.sizeBytes, 0);
    kept.push({ ...first, name: split.name, sizeBytes });
  }
  return kept;
}
