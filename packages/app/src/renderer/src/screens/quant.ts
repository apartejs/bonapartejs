/**
 * The quantisation a model file names, as llama.cpp and the hubs write it (`Q4_K_M`, `q4_0`, `IQ3_XXS`, `BF16`…),
 * in capitals; null when the name says none. A recommended model shows it beside its family (Paul, 2026-12-04).
 */
export function quantOf(file: string): string | null {
  const name = file.replace(/\.gguf$/i, '').replace(/-\d{5}-of-\d{5}$/i, '');
  const found = /(?:^|[-_.])((?:I?Q\d(?:_[A-Z0-9]+)*)|BF16|F16|F32)(?=$|[-_.])/i.exec(name);
  return found ? found[1]!.toUpperCase() : null;
}
