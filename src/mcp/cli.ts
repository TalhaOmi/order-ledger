import { mcpPaths } from "./config";
import { Tenants } from "./tenants";
import { TokenRegistry } from "./tokens";

const { dataDir, usersFile } = mcpPaths();
const registry = new TokenRegistry(usersFile);
const [cmd, id, ...flags] = process.argv.slice(2);

function usage(): never {
  console.error(`Usage:
  npm run mcp:user -- add <id> [--name "Full Name"] [--read-only] [--demo]
  npm run mcp:user -- list
  npm run mcp:user -- revoke <id>`);
  process.exit(2);
}

try {
  if (cmd === "add" && id) {
    const nameIdx = flags.indexOf("--name");
    const { user, token } = registry.add(id, {
      name: nameIdx >= 0 ? flags[nameIdx + 1] : undefined,
      readOnly: flags.includes("--read-only")
    });
    if (flags.includes("--demo")) {
      const tenants = new Tenants(dataDir);
      tenants.seedDemo(user.id);
      tenants.close();
    }
    console.log(`Created user "${user.id}"${user.readOnly ? " (read-only)" : ""}.`);
    console.log("Token (shown once, store it somewhere safe):\n");
    console.log(token);
  } else if (cmd === "list") {
    for (const u of registry.users()) console.log(`${u.id}\t${u.readOnly ? "read-only" : "read-write"}\t${u.createdAt}\t${u.name}`);
  } else if (cmd === "revoke" && id) {
    console.log(registry.revoke(id) ? `Revoked "${id}". Their data is kept on disk.` : `No such user "${id}".`);
  } else usage();
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
