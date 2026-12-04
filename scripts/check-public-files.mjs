import { execFileSync } from "node:child_process";

const git = (...args) => execFileSync("git", args, { encoding: "utf8" });
const files = git("ls-files", "--cached", "-z").split("\0").filter(Boolean);
const allowedEnvSamples = new Set([".env.example", ".env.worktree.example", "backend/.env.example"]);
const privateFiles = /(?:^|\/)(?:\.env(?:\.[^/]*)?|playwright-report|test-results|blob-report|auth\.json)(?:\/|$)|\.(?:dump|sql|sqlite3?|pem|p12|key|log)$/i;
const localHomePath = /(?:[A-Z]:[\\/]Users[\\/]|\/(?:Users|home)\/)[\w.-]+/i;
let violations = 0;

for (const file of files) {
  if (privateFiles.test(file) && !allowedEnvSamples.has(file)) {
    console.error("A restricted file is staged or tracked. Inspect git ls-files locally.");
    violations++;
  }
  if (/\.md$/i.test(file) && localHomePath.test(git("show", `:${file}`))) {
    console.error("A tracked Markdown document contains a local home path.");
    violations++;
  }
}

if (violations > 0) process.exitCode = 1;
