/**
 * Package Next.js Standalone Server as Sidecar Binary
 *
 * This script:
 * 1. Builds Next.js in standalone mode
 * 2. Packages the standalone server with Node.js runtime using pkg
 * 3. Renames with target triple suffix for Tauri
 * 4. Copies to src-tauri/binaries/
 */

import { execSync, spawnSync } from "child_process";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");

// Get platform info
const isWindows = process.platform === "win32";
const extension = isWindows ? ".exe" : "";

// Get target triple from rustc
function getTargetTriple() {
  try {
    const result = spawnSync("rustc", ["--print", "host-tuple"], {
      encoding: "utf-8",
    });
    if (result.stdout) {
      return result.stdout.trim();
    }
    // Fallback for older rustc versions
    const vResult = spawnSync("rustc", ["-Vv"], { encoding: "utf-8" });
    const match = vResult.stdout?.match(/host: (.+)/);
    return match?.[1] || "unknown";
  } catch {
    console.error("Failed to get target triple from rustc");
    process.exit(1);
  }
}

async function main() {
  console.log("📦 Packaging Next.js server as sidecar...\n");

  const targetTriple = getTargetTriple();
  console.log(`Target: ${targetTriple}`);

  // Ensure binaries directory exists
  const binariesDir = path.join(ROOT_DIR, "src-tauri", "binaries");
  if (!fs.existsSync(binariesDir)) {
    fs.mkdirSync(binariesDir, { recursive: true });
  }

  // Check if standalone build exists
  const standaloneDir = path.join(ROOT_DIR, ".next", "standalone");
  if (!fs.existsSync(standaloneDir)) {
    console.log("Building Next.js standalone...");
    execSync("npm run build", { cwd: ROOT_DIR, stdio: "inherit" });
  }

  // Create a simple entry point for the server
  const entryScript = `
const { createServer } = require('http');
const { parse } = require('url');
const next = require('next');

const dev = false;
const hostname = 'localhost';
const port = parseInt(process.env.PORT, 10) || 3000;

const app = next({ dev, hostname, port, dir: __dirname });
const handle = app.getRequestHandler();

app.prepare().then(() => {
  createServer(async (req, res) => {
    try {
      const parsedUrl = parse(req.url, true);
      await handle(req, res, parsedUrl);
    } catch (err) {
      console.error('Error occurred handling', req.url, err);
      res.statusCode = 500;
      res.end('internal server error');
    }
  }).listen(port, () => {
    console.log(\`> Server ready on http://\${hostname}:\${port}\`);
  });
});
`;

  const entryPath = path.join(standaloneDir, "server-entry.js");
  fs.writeFileSync(entryPath, entryScript);

  // Copy static and public folders
  const staticSrc = path.join(ROOT_DIR, ".next", "static");
  const staticDest = path.join(standaloneDir, ".next", "static");
  if (fs.existsSync(staticSrc) && !fs.existsSync(staticDest)) {
    console.log("Copying static assets...");
    fs.cpSync(staticSrc, staticDest, { recursive: true });
  }

  const publicSrc = path.join(ROOT_DIR, "public");
  const publicDest = path.join(standaloneDir, "public");
  if (fs.existsSync(publicSrc) && !fs.existsSync(publicDest)) {
    console.log("Copying public folder...");
    fs.cpSync(publicSrc, publicDest, { recursive: true });
  }

  // Package with pkg
  console.log("\nPackaging with pkg...");
  const outputName = `server-${targetTriple}${extension}`;
  const outputPath = path.join(binariesDir, outputName);

  // Determine pkg target based on platform
  let pkgTarget = "node18-";
  if (process.platform === "win32") {
    pkgTarget += "win-x64";
  } else if (process.platform === "darwin") {
    pkgTarget += process.arch === "arm64" ? "macos-arm64" : "macos-x64";
  } else {
    pkgTarget += "linux-x64";
  }

  try {
    execSync(
      `npx @yao-pkg/pkg ${entryPath} --target ${pkgTarget} --output "${outputPath}" --compress GZip`,
      { cwd: ROOT_DIR, stdio: "inherit" },
    );
    console.log(`\n✅ Sidecar packaged: ${outputPath}`);
  } catch (error) {
    console.error("Failed to package with pkg:", error);
    process.exit(1);
  }

  // Verify the binary exists
  if (fs.existsSync(outputPath)) {
    const stats = fs.statSync(outputPath);
    console.log(`   Size: ${(stats.size / 1024 / 1024).toFixed(2)} MB`);
  }
}

main().catch(console.error);
