import { describe, expect, it } from 'vitest';
import { publisherOf } from './publisher.js';

describe('who published a model file, to tell two of one name apart (Paul, 2026-12-04: LFM2.5 listed twice)', () => {
  it('LM Studio: the folder of the publisher, above the model’s own', () => {
    expect(publisherOf('C:\\Users\\p\\.lmstudio\\models\\lmstudio-community\\LFM2.5-1.2B-Instruct-GGUF\\LFM2.5-1.2B-Instruct-Q4_K_M.gguf')).toBe('lmstudio-community');
    expect(publisherOf('C:\\Users\\p\\.lmstudio\\models\\LiquidAI\\LFM2.5-1.2B-Instruct-GGUF\\LFM2.5-1.2B-Instruct-Q4_K_M.gguf')).toBe('LiquidAI');
    expect(publisherOf('/home/p/.lmstudio/models/unsloth/gemma/gemma.gguf')).toBe('unsloth');
  });

  it('the Hugging Face cache: the organisation of the repository', () => {
    expect(publisherOf('C:\\Users\\p\\.cache\\huggingface\\hub\\models--unsloth--Qwen3-8B-GGUF\\snapshots\\a6adef\\Qwen3-8B-Q8_0.gguf')).toBe('unsloth');
  });

  it('a file alone in a folder: that folder', () => {
    expect(publisherOf('D:\\modeles\\mon-modele.gguf')).toBe('modeles');
  });
});
