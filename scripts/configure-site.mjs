import {mkdir, writeFile} from "node:fs/promises";

const [projectId] = process.argv.slice(2);
if (!/^appgprj_[a-zA-Z0-9_-]+$/.test(projectId ?? "")) {
  throw new Error("Supply the project ID returned when you created your own private Site.");
}
await mkdir(".openai", {recursive: true});
await writeFile(".openai/hosting.json", JSON.stringify({
  project_id: projectId, d1: "DB", capabilities: ["mcp"]
}, null, 2) + "\n", {flag: "wx"});
