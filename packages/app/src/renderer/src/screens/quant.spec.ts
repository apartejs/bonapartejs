import { describe, expect, it } from 'vitest';
import { quantOf } from './quant.js';

describe('the quantisation a model file names (Paul, 2026-12-04: « la quantification, on ne la voit pas »)', () => {
  it('reads it from the file name, in capitals', () => {
    expect(quantOf('gemma-4-12b-it-qat-q4_0.gguf')).toBe('Q4_0');
    expect(quantOf('gemma-4-E2B_q4_0-it.gguf')).toBe('Q4_0');
    expect(quantOf('Qwen3-30B-A3B-Q4_K_M.gguf')).toBe('Q4_K_M');
    expect(quantOf('gemma-4-26B-A4B-it-UD-Q4_K_XL.gguf')).toBe('Q4_K_XL');
    expect(quantOf('model-IQ3_XXS.gguf')).toBe('IQ3_XXS');
    expect(quantOf('Qwen3-8B-Q8_0.gguf')).toBe('Q8_0');
    expect(quantOf('model-BF16.gguf')).toBe('BF16');
    expect(quantOf('Qwen4-35B-A3B-UD-Q4_K_XL-00001-of-00002.gguf')).toBe('Q4_K_XL');
  });

  it('says nothing when the name does not', () => {
    expect(quantOf('my-model.gguf')).toBeNull();
    expect(quantOf('Qwen3-4B.gguf')).toBeNull();
  });
});
