const fs = require("node:fs");
const path = require("node:path");

const source = path.resolve(process.cwd(), "resources");
const destination = path.resolve(process.cwd(), "dist", "resources");

if (!fs.existsSync(source)) {
  process.exit(0);
}

fs.rmSync(destination, { recursive: true, force: true });
fs.cpSync(source, destination, { recursive: true });
