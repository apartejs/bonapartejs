import { describe, expect, it } from 'vitest';
import { modelKind } from './model-kind.js';

const families = { gemma: 'Gemma', qwen: 'Qwen' } as Record<string, string>;
const format = (family: string, architecture: string) => `Format ${family} · ${architecture}`;

describe('what a model is said to be (Paul, 2026-12-04: LFM2.5 and Granite shown as « Qwen »)', () => {
  it('a model of the family: its family alone', () => {
    expect(modelKind('qwen', 'qwen3', families, format)).toBe('Qwen');
    expect(modelKind('qwen', 'qwen3moe', families, format)).toBe('Qwen');
    expect(modelKind('qwen', 'qwen2', families, format)).toBe('Qwen');
    expect(modelKind('gemma', 'gemma4', families, format)).toBe('Gemma');
  });

  it('another model that speaks a family’s format: the format, and what it really is', () => {
    expect(modelKind('qwen', 'lfm2', families, format)).toBe('Format Qwen · lfm2');
    expect(modelKind('qwen', 'granitehybrid', families, format)).toBe('Format Qwen · granitehybrid');
  });

  it('no family, or no architecture read: what is known', () => {
    expect(modelKind(null, 'lfm2', families, format)).toBeNull();
    expect(modelKind('qwen', null, families, format)).toBe('Qwen');
  });
});
