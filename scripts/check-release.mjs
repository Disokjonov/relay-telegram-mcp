import {execFileSync} from "node:child_process";

const allowed = new Set([
  ".gitignore", "AGENTS.md", "LICENSE", "README.md", "package.json", "package-lock.json",
  "db/schema.ts", "drizzle.config.ts", "drizzle/0000_windy_shadowcat.sql",
  "drizzle/meta/0000_snapshot.json", "drizzle/meta/_journal.json",
  "scripts/build.mjs", "scripts/check-release.mjs", "scripts/configure-site.mjs",
  "scripts/validate-artifact.mjs", "src/access.ts", "src/db.ts", "src/index.ts",
  "src/policy.ts", "src/qr.ts", "src/security.ts", "src/shims.ts", "src/socket.ts",
  "src/telegram.ts", "src/transport.ts", "src/ui.ts", "src/vault.ts", "src/worker.ts",
  "src/channel.ts", "src/channel-media.ts", "src/bot.ts",
  "src/questions.ts", "src/approvals.ts", "src/inbox.ts", "src/inbox-telegram.ts", "src/triage.ts",
  "test/channel.test.mjs", "test/fixture.mjs", "test/inbox.test.mjs", "test/entry.ts", "test/transport.test.mjs", "test/worker.test.mjs"
]);
const patterns = [
  /(?:appgprj_|oaiapp_)[0-9a-f]{16,}/i,
  /[\w-]+\.[\w-]+\.chatgpt\.site\b/i,
  /-----BEGIN (?:\w+ )*PRIVATE KEY-----/,
  /(?:gh[pousr]_|github_pat_|sk-(?:proj-)?)[A-Za-z0-9_-]{20,}/,
  /\b1[A-Za-z0-9+/=]{320,}/,
  /tg:\/\/login\?token=[a-zA-Z0-9_-]{15,}/,
  /(?:TG_API_HASH|RELAY_VAULT_KEY|TG_SESSION)["']?\s*[:=]\s*["'][a-zA-Z0-9+/=]{30,}/i,
  /\bBearer\s+[\w.+/-]{20,}/i
];
const entries = execFileSync("git", ["ls-files","--stage","-z"], {encoding:"utf8"}).split("\0").filter(Boolean);
if (entries.length !== allowed.size) throw new Error("Distribution inventory changed; review the staged files.");
for (const entry of entries) {
  const [mode, oid, stage, name] = entry.split(/[ \t]/);
  if (!allowed.has(name) || mode !== "100644" || stage !== "0") throw new Error("Unexpected staged path or file mode.");
  const bytes = execFileSync("git", ["cat-file","blob",oid]);
  const content = new TextDecoder("utf-8", {fatal:true}).decode(bytes);
  if (bytes.includes(0) || patterns.some(pattern => pattern.test(content)))
    throw new Error("Review potential sensitive content in " + name);
}
console.log("Reviewed distribution inventory and credential patterns in " + entries.length + " staged files.");
