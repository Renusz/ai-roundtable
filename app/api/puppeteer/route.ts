/**
 * Puppeteer API Route
 * 
 * Endpoints for Web UI automation via Puppeteer.
 * 
 * POST /api/puppeteer - Send message to a provider
 * GET /api/puppeteer - Get status of all sessions
 */

import { NextRequest, NextResponse } from 'next/server';
import * as puppeteerService from '@/lib/puppeteer/service';

export async function GET() {
  try {
    const status = puppeteerService.getStatus();
    return NextResponse.json(status);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { action, provider, prompt, systemPrompt } = body;
    
    // Validate provider against allowlist
    const ALLOWED_PROVIDERS = ['chatgpt', 'claude', 'gemini', 'deepseek', 'grok', 'perplexity', 'kimi', 'zai'];
    if (provider && !ALLOWED_PROVIDERS.includes(provider)) {
      return NextResponse.json(
        { error: `Invalid provider: ${provider}. Allowed: ${ALLOWED_PROVIDERS.join(', ')}` },
        { status: 400 }
      );
    }
    
    switch (action) {
      case 'connect':
        // Open browser and navigate to provider
        await puppeteerService.getSession(provider);
        const isAuth = await puppeteerService.checkAuth(provider);
        return NextResponse.json({ 
          provider, 
          connected: true,
          authenticated: isAuth,
        });
        
      case 'send':
        // Send a message
        if (!prompt) {
          return NextResponse.json(
            { error: 'prompt is required' },
            { status: 400 }
          );
        }
        const result = await puppeteerService.sendMessage(provider, prompt, systemPrompt);
        return NextResponse.json(result);
        
      case 'sendWithAttachment':
        // Send a message with file attachment
        if (!prompt) {
          return NextResponse.json(
            { error: 'prompt is required' },
            { status: 400 }
          );
        }
        const { attachmentBase64, attachmentName } = body;
        if (!attachmentBase64 || !attachmentName) {
          return NextResponse.json(
            { error: 'attachmentBase64 and attachmentName are required' },
            { status: 400 }
          );
        }
        
        // Save the file temporarily
        const { saveTempFileBase64, deleteTempFile } = await import('@/lib/puppeteer/temp-file');
        let tempFilePath: string | null = null;
        try {
          tempFilePath = await saveTempFileBase64(attachmentBase64, attachmentName);
          const attachResult = await puppeteerService.sendMessageWithAttachment(
            provider, 
            prompt, 
            tempFilePath,
            systemPrompt
          );
          return NextResponse.json(attachResult);
        } finally {
          // Clean up temp file
          if (tempFilePath) {
            await deleteTempFile(tempFilePath);
          }
        }
        
      case 'newChat':
        // Start a new chat
        await puppeteerService.startNewChat(provider);
        return NextResponse.json({ provider, success: true });
        
      case 'checkAuth':
        // Check if authenticated
        const authenticated = await puppeteerService.checkAuth(provider);
        return NextResponse.json({ provider, authenticated });
        
      case 'close':
        // Close a session
        await puppeteerService.closeSession(provider);
        return NextResponse.json({ provider, closed: true });
        
      case 'closeAll':
        // Close all sessions
        await puppeteerService.closeAllSessions();
        return NextResponse.json({ closed: true });
        
      default:
        return NextResponse.json(
          { error: `Unknown action: ${action}` },
          { status: 400 }
        );
    }
  } catch (error) {
    console.error('[Puppeteer API] Error:', error);
    return NextResponse.json(
      { 
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error' 
      },
      { status: 500 }
    );
  }
}
