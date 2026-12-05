import path from "node:path";
import type * as NodePty from "node-pty";

function loadPty(): typeof NodePty {
  const electron = process as NodeJS.Process & { resourcesPath?: string; defaultApp?: boolean };
  if (!electron.resourcesPath || electron.defaultApp) return require("node-pty");
  // The native module and its worker both need paths on disk outside app.asar.
  const modulePath = path.join(electron.resourcesPath, "app.asar.unpacked", "node_modules", "node-pty", "lib", "index.js");
  const nodeModule = process.getBuiltinModule("node:module") as typeof import("node:module");
  return nodeModule.createRequire(process.execPath)(modulePath);
}

let pty: typeof NodePty | undefined;
export function spawnPty(...args: Parameters<typeof NodePty.spawn>): NodePty.IPty {
  return (pty ??= loadPty()).spawn(...args);
}
