import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';

// GET /api/health - Health check endpoint
export async function GET() {
  const checks = {
    status: 'healthy',
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    checks: {
      database: 'unknown',
      openrouter: 'unknown',
    },
  };

  // Check database connectivity
  try {
    await prisma.$queryRaw`SELECT 1`;
    checks.checks.database = 'healthy';
  } catch {
    checks.checks.database = 'unhealthy';
    checks.status = 'degraded';
  }

  // Check OpenRouter API key is configured
  const hasApiKey = !!process.env.OPENROUTER_API_KEY;
  checks.checks.openrouter = hasApiKey ? 'configured' : 'not_configured';

  const httpStatus = checks.status === 'healthy' ? 200 : 503;

  return NextResponse.json(checks, { status: httpStatus });
}
