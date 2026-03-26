/**
 * Maps provider keywords to their logo paths.
 * Each entry is [keywords[], logoPath].
 */
export const PROVIDER_LOGO_MAP: Record<string, string> = {
  openai: "/ai-logos/chatgpt-icon.png",
  gpt: "/ai-logos/chatgpt-icon.png",
  anthropic: "/ai-logos/claude-ai-icon.png",
  claude: "/ai-logos/claude-ai-icon.png",
  google: "/ai-logos/google-gemini-icon.png",
  gemini: "/ai-logos/google-gemini-icon.png",
  deepseek: "/ai-logos/deepseek-logo-icon.png",
  "x-ai": "/ai-logos/grok-icon.png",
  xai: "/ai-logos/grok-icon.png",
  grok: "/ai-logos/grok-icon.png",
  perplexity: "/ai-logos/perplexity-ai-icon.webp",
  pplx: "/ai-logos/perplexity-ai-icon.webp",
  moonshot: "/ai-logos/kimi-ai-icon.png",
  kimi: "/ai-logos/kimi-ai-icon.png",
  meta: "/ai-logos/MetaIcon.png",
  llama: "/ai-logos/MetaIcon.png",
  qwen: "/ai-logos/Qwen-Icon.png",
  nvidia: "/ai-logos/Nvidia-Icon.png",
  nemotron: "/ai-logos/Nvidia-Icon.png",
  arcee: "/ai-logos/Arcee-Icon.png",
  tng: "/ai-logos/TNGIcon.png",
  "z-ai": "/ai-logos/ZAI-icon.png",
  zai: "/ai-logos/ZAI-icon.png",
  glm: "/ai-logos/ZAI-icon.png",
};

// Pre-sorted keywords longest-first so that e.g. "x-ai" matches before "ai"
const SORTED_KEYWORDS = Object.keys(PROVIDER_LOGO_MAP).sort(
  (a, b) => b.length - a.length
);

/** Return the logo asset path for a given model ID, or null if unknown. */
export function getAiLogoPath(modelId: string): string | null {
  const id = modelId.toLowerCase();
  for (const keyword of SORTED_KEYWORDS) {
    if (id.includes(keyword)) {
      return PROVIDER_LOGO_MAP[keyword];
    }
  }
  return null;
}
