const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
for (const name of ["dist", ".next"]) {
  const target = path.join(root, name);
  if (fs.existsSync(target) && path.dirname(target) === root) {
    fs.rmSync(target, { recursive: true, force: true });
  }
}
