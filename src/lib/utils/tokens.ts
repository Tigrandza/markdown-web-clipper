// src/lib/utils/tokens.ts
// CONTEXT.md D-06: simple character-based token approximation.
// Avoids pulling a tokenizer dependency; the popup footer's only need is a
// rough estimate so the user can decide whether to copy/paste into an LLM.
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}
