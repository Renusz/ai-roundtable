import type { OpenRouterModel } from "./types";

const CODER_MODEL_PATTERNS: RegExp[] = [
  /coder/i,
  /codestral/i,
  /devstral/i,
  /starcoder/i,
  /codegemma/i,
  /codellama/i,
  /code-?llama/i,
  /deepseek-?coder/i,
  /qwen.*coder/i,
  /codeqwen/i,
  /codegeex/i,
  /magicoder/i,
  /codex/i,
];

export function isCodingOnlyModel(
  model: Pick<OpenRouterModel, "id" | "name" | "description">
): boolean {
  const haystack = `${model.id} ${model.name || ""} ${model.description || ""}`.toLowerCase();
  return CODER_MODEL_PATTERNS.some((pattern) => pattern.test(haystack));
}

export function isCodingOnlyModelId(modelId: string): boolean {
  return isCodingOnlyModel({ id: modelId, name: "", description: "" });
}
