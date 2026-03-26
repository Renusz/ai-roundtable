import { NextResponse } from 'next/server';
import { fetchWithRetry, createApiError } from '@/lib/api-utils';

// GET /api/credits - Check OpenRouter credits/limits
export async function GET(request: Request) {
  // Get API key from header (user-provided) or fall back to env var (dev mode)
  const userApiKey = request.headers.get('X-OpenRouter-Key');
  const apiKey = userApiKey || process.env.OPENROUTER_API_KEY;

  if (!apiKey) {
    return NextResponse.json({
      credits: null,
      error: 'No API key provided',
      message: 'Please add your OpenRouter API key'
    });
  }

  try {
    const response = await fetchWithRetry('https://openrouter.ai/api/v1/key', {
      headers: {
        'Authorization': `Bearer ${apiKey}`,
      },
      timeout: 10000, // 10 seconds
      retries: 2,
    });

    if (!response.ok) {
      throw createApiError('Failed to fetch credits', response.status);
    }

    const data = await response.json();
    
    return NextResponse.json({
      credits: {
        label: data.data.label,
        usage: data.data.usage,
        limit: data.data.limit,
        limit_remaining: data.data.limit_remaining,
        is_free_tier: data.data.is_free_tier,
        usage_daily: data.data.usage_daily,
      }
    });
  } catch (error) {
    console.error('Error fetching credits:', error);
    return NextResponse.json(
      { 
        credits: null,
        error: 'Failed to fetch credits'
      },
      { status: 500 }
    );
  }
}
