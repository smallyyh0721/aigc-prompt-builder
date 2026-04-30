const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const standaloneRoot = path.join(root, ".next", "standalone");
const staticSource = path.join(root, ".next", "static");
const staticTarget = path.join(standaloneRoot, ".next", "static");
const publicSource = path.join(root, "public");
const publicTarget = path.join(standaloneRoot, "public");
const runtimeTarget = path.join(standaloneRoot, "runtime");
const scriptsSource = path.join(root, "scripts");
const scriptsTarget = path.join(standaloneRoot, "scripts");
const pythonRequirementsSource = path.join(root, "requirements-python.txt");
const pythonRequirementsTarget = path.join(standaloneRoot, "requirements-python.txt");
const nextServerRuntimeSource = path.join(root, "node_modules", "next", "dist", "compiled", "next-server");
const nextServerRuntimeTarget = path.join(
  standaloneRoot,
  "node_modules",
  "next",
  "dist",
  "compiled",
  "next-server"
);

function copyIfExists(source, target) {
  if (!fs.existsSync(source)) return;
  fs.rmSync(target, { recursive: true, force: true });
  fs.cpSync(source, target, { recursive: true });
}

if (!fs.existsSync(standaloneRoot)) {
  throw new Error("Missing .next/standalone. Run `npm run build` first.");
}

copyIfExists(staticSource, staticTarget);
copyIfExists(publicSource, publicTarget);
copyIfExists(nextServerRuntimeSource, nextServerRuntimeTarget);
copyIfExists(scriptsSource, scriptsTarget);
if (fs.existsSync(pythonRequirementsSource)) {
  fs.copyFileSync(pythonRequirementsSource, pythonRequirementsTarget);
}
fs.rmSync(runtimeTarget, { recursive: true, force: true });
