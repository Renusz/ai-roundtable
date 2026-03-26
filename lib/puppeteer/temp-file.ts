/**
 * Temp File Storage Utility
 * 
 * Handles temporary file storage for Web UI file uploads.
 * Files are stored in the system temp directory and cleaned up after use.
 */

import fs from 'fs';
import path from 'path';
import os from 'os';
import { v4 as uuidv4 } from 'uuid';

const TEMP_DIR = path.join(os.tmpdir(), 'llm-groupchat-uploads');
const MAX_AGE_MS = 5 * 60 * 1000; // 5 minutes

// Ensure temp directory exists
function ensureTempDir(): void {
  if (!fs.existsSync(TEMP_DIR)) {
    fs.mkdirSync(TEMP_DIR, { recursive: true });
  }
}

/**
 * Save a file buffer to temp storage
 */
export async function saveTempFile(
  buffer: Buffer,
  originalName: string
): Promise<string> {
  ensureTempDir();
  
  const ext = path.extname(originalName);
  const filename = `${uuidv4()}${ext}`;
  const filePath = path.join(TEMP_DIR, filename);
  
  await fs.promises.writeFile(filePath, buffer);
  
  console.log(`[TempFile] Saved: ${filePath}`);
  return filePath;
}

/**
 * Save a base64 encoded file to temp storage
 */
export async function saveTempFileBase64(
  base64Data: string,
  originalName: string
): Promise<string> {
  // Remove data URL prefix if present
  const base64Content = base64Data.replace(/^data:[^;]+;base64,/, '');
  const buffer = Buffer.from(base64Content, 'base64');
  return saveTempFile(buffer, originalName);
}

/**
 * Delete a temp file
 */
export async function deleteTempFile(filePath: string): Promise<void> {
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const maxAttempts = 5;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      if (!fs.existsSync(filePath)) return;
      await fs.promises.unlink(filePath);
      console.log(`[TempFile] Deleted: ${filePath}`);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code;
      if (code === 'ENOENT') return;
      if ((code === 'EBUSY' || code === 'EPERM') && attempt < maxAttempts) {
        await sleep(150 * attempt);
        continue;
      }
      console.error(`[TempFile] Error deleting ${filePath}:`, error);
      return;
    }
  }
}

/**
 * Cleanup old temp files
 */
export async function cleanupTempFiles(): Promise<void> {
  ensureTempDir();
  
  try {
    const files = await fs.promises.readdir(TEMP_DIR);
    const now = Date.now();
    
    for (const file of files) {
      const filePath = path.join(TEMP_DIR, file);
      const stat = await fs.promises.stat(filePath);
      
      if (now - stat.mtimeMs > MAX_AGE_MS) {
        await deleteTempFile(filePath);
      }
    }
  } catch (error) {
    console.error('[TempFile] Error during cleanup:', error);
  }
}

/**
 * Get file info
 */
export function getFileInfo(filePath: string): { 
  exists: boolean; 
  size?: number; 
  ext?: string;
  mimeType?: string;
} {
  if (!fs.existsSync(filePath)) {
    return { exists: false };
  }
  
  const stat = fs.statSync(filePath);
  const ext = path.extname(filePath).toLowerCase();
  
  // Map extensions to MIME types
  const mimeTypes: Record<string, string> = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.pdf': 'application/pdf',
    '.doc': 'application/msword',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.txt': 'text/plain',
  };
  
  return {
    exists: true,
    size: stat.size,
    ext,
    mimeType: mimeTypes[ext] || 'application/octet-stream',
  };
}
