import {build} from "esbuild";
import {resolve} from "node:path";
import {copyFile,mkdir} from "node:fs/promises";
const replacements = {
  crypto: "telegram/crypto/crypto.js", path: "path-browserify",
};
const unsupported = new Set(["net","tls","socks","websocket","fs","os","node-localstorage"]);
const plugin = {name:"worker-platform",setup(b){
  b.onResolve({filter:/^(crypto|path)$/}, a=>({path:resolve("node_modules",replacements[a.path],a.path==="path"?"index.js":"")}));
  b.onResolve({filter:/^(net|tls|socks|websocket|fs|os|node-localstorage|util)$/},a=>({path:a.path,namespace:"worker-shim"}));
  b.onLoad({filter:/.*/,namespace:"worker-shim"},a=>({
    contents:unsupported.has(a.path)?"module.exports = Object.freeze({});":"exports.inspect = Object.assign(String,{custom:Symbol.for('nodejs.util.inspect.custom')});"
  }));
}};
await mkdir("dist/.openai",{recursive:true});
const test=process.argv.includes("--test");
await build({entryPoints:[test?"test/entry.ts":"src/index.ts"],outfile:test?"outputs/testing.mjs":"dist/server/index.js",bundle:true,format:"esm",platform:"browser",target:"es2022",minify:true,drop:["console","debugger"],inject:["./src/shims.ts"],define:{"process.env.NODE_ENV":'"production"'},plugins:[plugin],legalComments:"eof"});
if (!process.argv.includes("--mock") && !test) await copyFile(".openai/hosting.json","dist/.openai/hosting.json");
if (!process.argv.includes("--mock") && !test) {
  const {cp} = await import("node:fs/promises");
  await cp("drizzle", "dist/drizzle", {recursive:true});
}
