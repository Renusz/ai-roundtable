import { NextResponse } from 'next/server';
import { fetchWithRetry, createApiError } from '@/lib/api-utils';

// Known model variants
const KNOWN_VARIANTS = [':free', ':extended', ':exacto', ':thinking', ':online', ':nitro'];

// Preferred providers - ordered by popularity and availability
const PREFERRED_PROVIDERS = [
  'openai',
  'google',
  'anthropic',
  'x-ai',
  'deepseek',
  'meta-llama',
  'qwen',
  'z-ai',
  'tngtech',
  'nvidia',
  'arcee-ai',
  'moonshotai',
];

// Extended model interface with variants
interface ModelWithVariants {
  id: string;
  name: string;
  description?: string;
  context_length: number;
  pricing: { prompt: string; completion: string };
  provider: string;
  variants: string[]; // Available variants for this model
}

// In-memory cache for models
let modelsCache: ModelWithVariants[] | null = null;
let cacheTimestamp: number = 0;
const CACHE_DURATION = 5 * 60 * 1000; // 5 minutes

// Fallback models when API key is not available
const FALLBACK_MODELS: ModelWithVariants[] = [
  {
    id: 'openai/gpt-4o',
    name: 'GPT-4o',
    description: 'OpenAI GPT-4o - Most capable model',
    context_length: 128000,
    pricing: { prompt: '0.0000025', completion: '0.00001' },
    provider: 'openai',
    variants: [],
  },
  {
    id: 'openai/gpt-4o-mini',
    name: 'GPT-4o Mini',
    description: 'OpenAI GPT-4o Mini - Fast and affordable',
    context_length: 128000,
    pricing: { prompt: '0.00000015', completion: '0.0000006' },
    provider: 'openai',
    variants: [],
  },
  {
    id: 'anthropic/claude-sonnet-4',
    name: 'Claude Sonnet 4',
    description: 'Anthropic Claude Sonnet 4 - Latest Claude model',
    context_length: 200000,
    pricing: { prompt: '0.000003', completion: '0.000015' },
    provider: 'anthropic',
    variants: [],
  },
  {
    id: 'google/gemini-2.0-flash-001',
    name: 'Gemini 2.0 Flash',
    description: 'Google Gemini 2.0 Flash',
    context_length: 1000000,
    pricing: { prompt: '0.0000001', completion: '0.0000004' },
    provider: 'google',
    variants: [],
  },
  {
    id: 'deepseek/deepseek-chat',
    name: 'DeepSeek Chat',
    description: 'DeepSeek Chat - Cost effective',
    context_length: 64000,
    pricing: { prompt: '0.00000014', completion: '0.00000028' },
    provider: 'deepseek',
    variants: [],
  },
  {
    id: 'x-ai/grok-2',
    name: 'Grok 2',
    description: 'xAI Grok 2',
    context_length: 131072,
    pricing: { prompt: '0.000002', completion: '0.000010' },
    provider: 'x-ai',
    variants: [],
  },
  {
    id: 'moonshotai/kimi-k2-0905',
    name: 'Kimi K2',
    description: 'Moonshot AI Kimi K2',
    context_length: 131072,
    pricing: { prompt: '0.0000006', completion: '0.0000024' },
    provider: 'moonshotai',
    variants: [],
  },
];

// Helper to extract base model ID and variant
function parseModelId(modelId: string): { baseId: string; variant: string | null } {
  for (const variant of KNOWN_VARIANTS) {
    if (modelId.endsWith(variant)) {
      return {
        baseId: modelId.slice(0, -variant.length),
        variant: variant.slice(1), // Remove leading colon
      };
    }
  }
  return { baseId: modelId, variant: null };
}

// Helper to get provider from model ID
function getProvider(modelId: string): string {
  return modelId.split('/')[0] || 'unknown';
}

// GET /api/models - Fetch available models from OpenRouter
export async function GET(request: Request) {
  // Get API key from header (user-provided) or fall back to env var (dev mode)
  const userApiKey = request.headers.get('X-OpenRouter-Key');
  const apiKey = userApiKey || process.env.OPENROUTER_API_KEY;

  // Return cached data if still valid
  if (modelsCache && Date.now() - cacheTimestamp < CACHE_DURATION) {
    return NextResponse.json({ 
      models: modelsCache,
      cached: true,
      source: apiKey ? 'openrouter' : 'fallback'
    });
  }

  // No API key - return fallback models
  if (!apiKey) {
    modelsCache = FALLBACK_MODELS;
    cacheTimestamp = Date.now();
    return NextResponse.json({ 
      models: FALLBACK_MODELS,
      cached: false,
      source: 'fallback',
      message: 'No API key provided. Using fallback models.'
    });
  }

  try {
    const response = await fetchWithRetry('https://openrouter.ai/api/v1/models', {
      headers: {
        'Authorization': `Bearer ${apiKey}`,
      },
      timeout: 15000, // 15 seconds for models list
      retries: 2,
    });

    if (!response.ok) {
      const error = createApiError(`OpenRouter API error`, response.status);
      throw error;
    }

    const data = await response.json();
    
    // Build a map of base models to their variants
    const modelMap = new Map<string, {
      model: { id: string; name: string; description?: string; context_length: number; pricing: { prompt: string; completion: string } };
      variants: Set<string>;
    }>();
    
    // Process all models
    for (const model of data.data) {
      const { baseId, variant } = parseModelId(model.id);
      const provider = getProvider(baseId);
      
      // Only include preferred providers
      if (!PREFERRED_PROVIDERS.includes(provider)) continue;
      
      if (!modelMap.has(baseId)) {
        // First time seeing this base model
        modelMap.set(baseId, {
          model: {
            id: baseId,
            name: model.name.replace(/ \(.*variant\)/i, ''), // Clean up variant names
            description: model.description,
            context_length: model.context_length,
            pricing: model.pricing,
          },
          variants: new Set(),
        });
      }
      
      // Add variant if this is a variant model
      if (variant) {
        modelMap.get(baseId)!.variants.add(variant);
      }
    }
    
    // Convert map to array
    const models: ModelWithVariants[] = Array.from(modelMap.values()).map(({ model, variants }) => ({
      ...model,
      provider: getProvider(model.id),
      variants: Array.from(variants).sort(),
    }));
    
    // Sort by provider priority, then by name
    const providerPriority: Record<string, number> = {
      'openai': 1,
      'google': 2,
      'anthropic': 3,
      'x-ai': 4,
      'deepseek': 5,
      'meta-llama': 6,
      'qwen': 7,
      'z-ai': 8,
      'tngtech': 9,
      'nvidia': 10,
      'arcee-ai': 11,
      'moonshotai': 12,
    };
    
    models.sort((a, b) => {
      const priorityA = providerPriority[a.provider] || 99;
      const priorityB = providerPriority[b.provider] || 99;
      if (priorityA !== priorityB) return priorityA - priorityB;
      return a.name.localeCompare(b.name);
    });

    // Update cache
    modelsCache = models;
    cacheTimestamp = Date.now();

    return NextResponse.json({ 
      models,
      cached: false,
      source: 'openrouter',
      totalModels: models.length,
      variantCounts: {
        thinking: models.filter(m => m.variants.includes('thinking')).length,
        exacto: models.filter(m => m.variants.includes('exacto')).length,
        online: models.filter(m => m.variants.includes('online')).length,
        nitro: models.filter(m => m.variants.includes('nitro')).length,
        free: models.filter(m => m.variants.includes('free')).length,
      }
    });
  } catch (error) {
    console.error('Error fetching models:', error);
    
    // Return fallback on error
    return NextResponse.json({ 
      models: FALLBACK_MODELS,
      cached: false,
      source: 'fallback',
      error: 'Failed to fetch from OpenRouter, using fallback models'
    });
  }
}
