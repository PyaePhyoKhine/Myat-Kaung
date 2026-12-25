import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import readline from "node:readline";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const APP_DATABASE = "myat_kaung";
const TEST_DATABASE_NAME = "myat_kaung_test";
const MAINTENANCE_DATABASE = "postgres";
const PUBLIC_JWT_PLACEHOLDER = "replace-with-a-long-random-string-32chars-min";
const LOOKUP_APP_DATABASE_SQL = "SELECT 1 FROM pg_database WHERE datname = $1";
const ROLE_PRIVILEGE_SQL = "SELECT rolcreatedb, rolsuper FROM pg_roles WHERE rolname = current_user";
const CREATE_APP_DATABASE_SQL = "CREATE DATABASE myat_kaung WITH ENCODING 'UTF8' TEMPLATE template0";
const PRISMA_GENERATE_ARGS = ["prisma", "generate"];
const PRISMA_MIGRATE_ARGS = ["prisma", "migrate", "deploy"];

const children = [];
let stopping = false;

export class SetupError extends Error {
  constructor(message) {
    super(message);
    this.name = "SetupError";
  }
}

export function redact(text) {
  return String(text)
    .replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, "postgresql://<redacted>")
    .replace(/\b(PGPASSWORD|JWT_SECRET|PASSWORD)\s*=\s*\S+/gi, "$1=<redacted>");
}

export function isDirectRun(argv1, moduleUrl) {
  if (!argv1 || argv1 === "-") return false;
  try {
    const invoked = fs.realpathSync.native(path.resolve(argv1));
    const current = fs.realpathSync.native(fileURLToPath(moduleUrl));
    return invoked === current;
  } catch {
    return false;
  }
}

export function assertSupportedNode(version) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(String(version).trim());
  if (!match) throw new SetupError(`Node version မဖတ်နိုင်ပါ: ${version}`);
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const supported = (major === 20 && minor >= 19) || (major === 22 && minor >= 12) || major >= 24;
  if (!supported) {
    throw new SetupError(`Node ${version} ကို Prisma 7.10.1 က မထောက်ပံ့ပါ။ Node ^20.19၊ ^22.12 သို့မဟုတ် >=24 လိုအပ်သည်။`);
  }
}

export function assertNpmVersion(version) {
  const major = Number(String(version).trim().split(".")[0]);
  if (!Number.isInteger(major) || major < 7) {
    throw new SetupError(`npm ${version} သည် ဟောင်းလွန်းသည်။ lockfileVersion 3 အတွက် npm 7 သို့မဟုတ် အသစ်ပိုလိုသည်။`);
  }
}

export function commandSpec(tool, args, platform) {
  if (tool !== "npm" && tool !== "npx") throw new SetupError("မသိသော command ဖြစ်သည်။");
  if (!Array.isArray(args) || args.some((arg) => typeof arg !== "string" || arg.length === 0)) {
    throw new SetupError("command argument မမှန်ပါ။");
  }
  return {
    command: platform === "win32" ? `${tool}.cmd` : tool,
    args: [...args],
    shell: platform === "win32",
    windowsHide: true,
  };
}

export function killSpec(pid, platform) {
  if (!Number.isInteger(pid) || pid <= 0) throw new SetupError("process id မမှန်ပါ။");
  if (platform === "win32") return { command: "taskkill", args: ["/pid", String(pid), "/t", "/f"], shell: false };
  return { signal: "SIGTERM", pid: -pid };
}

export function devServerSpec(prefix, platform) {
  if (prefix !== "server" && prefix !== "web") throw new SetupError("dev server မမှန်ပါ။");
  const spec = commandSpec("npm", ["run", "dev", "--prefix", prefix], platform);
  return { ...spec, detached: platform !== "win32" };
}

export function childEnv(source) {
  const env = { ...source };
  delete env.NODE_ENV;
  delete env.npm_config_production;
  delete env.NPM_CONFIG_PRODUCTION;
  delete env.PORT;
  delete env.DATABASE_URL;
  delete env.TEST_DATABASE_URL;
  delete env.JWT_SECRET;
  delete env.PGHOST;
  delete env.PGPORT;
  delete env.PGUSER;
  delete env.PGDATABASE;
  delete env.PGPASSWORD;
  return env;
}

export function assertApiPort(rawPort) {
  if (rawPort === undefined || rawPort === null || String(rawPort).trim() === "") return;
  if (String(rawPort).trim() !== "4000") {
    throw new SetupError(`PORT သည် ${String(rawPort).trim()} ဖြစ်နေသည်။ Web proxy က API port 4000 ကိုသာ ချိတ်သည်။ Setup ကို ရပ်ထားသည်။ server/.env ကို မပြင်ပါ။ Migration မလုပ်ပါ။`);
  }
}

export function assertAppDatabaseUrl(value) {
  if (!value || !String(value).trim()) throw new SetupError("DATABASE_URL မရှိပါ။ Migration မလုပ်ပါ။");
  let url;
  try {
    url = new URL(String(value).trim());
  } catch {
    throw new SetupError("DATABASE_URL ပုံစံ မမှန်ပါ။ Migration မလုပ်ပါ။");
  }
  const protocol = url.protocol.toLowerCase();
  if (protocol !== "postgresql:" && protocol !== "postgres:") {
    throw new SetupError("DATABASE_URL သည် PostgreSQL URL ဖြစ်ရမည်။ Migration မလုပ်ပါ။");
  }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host !== "localhost" && host !== "127.0.0.1") {
    throw new SetupError("DATABASE_URL သည် localhost သို့မဟုတ် 127.0.0.1 ကိုသာ ညွှန်ရမည်။ Migration မလုပ်ပါ။");
  }
  if ((url.port || "5432") !== "5432") {
    throw new SetupError("DATABASE_URL port သည် 5432 ဖြစ်ရမည်။ Migration မလုပ်ပါ။");
  }
  let database = "";
  try {
    database = decodeURIComponent(url.pathname.replace(/^\//, ""));
  } catch {
    throw new SetupError("DATABASE_URL database အမည် မဖတ်နိုင်ပါ။ Migration မလုပ်ပါ။");
  }
  if (database !== APP_DATABASE) {
    throw new SetupError("DATABASE_URL သည် database myat_kaung ကိုသာ ညွှန်ရမည်။ အခြား database ကို migration မလုပ်ပါ။");
  }
  if (!url.username) throw new SetupError("DATABASE_URL တွင် PostgreSQL user မရှိပါ။ Migration မလုပ်ပါ။");
  if (url.searchParams.has("host") || url.searchParams.has("socket")) {
    throw new SetupError("DATABASE_URL တွင် host override မသုံးရပါ။ Migration မလုပ်ပါ။");
  }
  const schema = url.searchParams.get("schema");
  if (schema !== null && schema !== "public") {
    throw new SetupError("DATABASE_URL schema သည် public ဖြစ်ရမည်။ Migration မလုပ်ပါ။");
  }
  return url;
}

export function assertJwtSecret(secret) {
  if (!secret || !String(secret).trim()) {
    throw new SetupError("JWT_SECRET မရှိပါ။ ရှိပြီးသား server/.env ကို မပြင်ပါ။");
  }
  const value = String(secret);
  if (value.length < 32 || value.includes("change-me") || value === PUBLIC_JWT_PLACEHOLDER) {
    throw new SetupError("JWT_SECRET သည် အနည်းဆုံး 32 လုံးရှိရပြီး example placeholder မဖြစ်ရပါ။ ရှိပြီးသား server/.env ကို မပြင်ပါ။");
  }
}

export function generateJwtSecret(randomBytes = (size) => crypto.randomBytes(size)) {
  const secret = randomBytes(32).toString("base64url");
  assertJwtSecret(secret);
  return secret;
}

export function buildDatabaseUrl({ user, password, database }) {
  if (database !== APP_DATABASE && database !== TEST_DATABASE_NAME) {
    throw new SetupError("Setup သည် myat_kaung နှင့် .env ထဲက test URL အတွက် myat_kaung_test ကိုသာ ရေးသည်။");
  }
  if (!user || !password || /[\u0000\r\n]/.test(user) || /[\u0000\r\n]/.test(password)) {
    throw new SetupError("PostgreSQL TCP password authentication အတွက် user နှင့် password လိုသည်။");
  }
  const auth = `${encodeURIComponent(user)}:${encodeURIComponent(password)}`;
  return `postgresql://${auth}@127.0.0.1:5432/${database}?schema=public`;
}

export function renderEnvFile({ databaseUrl, testDatabaseUrl, jwtSecret }) {
  assertAppDatabaseUrl(databaseUrl);
  const testUrl = new URL(testDatabaseUrl);
  const testDatabase = decodeURIComponent(testUrl.pathname.replace(/^\//, ""));
  if (testDatabase !== TEST_DATABASE_NAME) {
    throw new SetupError("TEST_DATABASE_URL သည် myat_kaung_test ကိုသာ ညွှန်ရမည်။ Database ကို Setup က မဖန်တီးပါ။");
  }
  if (testUrl.hostname !== "127.0.0.1" || (testUrl.port || "5432") !== "5432") {
    throw new SetupError("TEST_DATABASE_URL သည် 127.0.0.1:5432 ဖြစ်ရမည်။");
  }
  for (const value of [databaseUrl, testDatabaseUrl, jwtSecret]) {
    if (/[\u0000\r\n"]/.test(value)) throw new SetupError("server/.env ထဲ မရေးနိုင်သော စာလုံး ပါနေသည်။");
  }
  assertJwtSecret(jwtSecret);
  return [
    "# Created by npm run setup. This file is gitignored.",
    `DATABASE_URL="${databaseUrl}"`,
    `TEST_DATABASE_URL="${testDatabaseUrl}"`,
    `JWT_SECRET="${jwtSecret}"`,
    "PORT=4000",
    "TRUST_PROXY=0",
    "",
  ].join("\n");
}

export function canCreateDatabase(row) {
  const flag = (value) => value === true || value === "t" || value === "true";
  return flag(row?.rolcreatedb) || flag(row?.rolsuper);
}

export function isIdentOrPeerError(error) {
  const message = String(error?.message ?? "");
  return /ident authentication failed/i.test(message) || /peer authentication failed/i.test(message);
}

export function isInvalidPasswordError(error) {
  const message = String(error?.message ?? "");
  return error?.code === "28P01" || /password authentication failed/i.test(message);
}

export function isDuplicateDatabaseError(error) {
  return error?.code === "42P04" || /already exists/i.test(String(error?.message ?? ""));
}

export function isPgHbaError(error) {
  return /pg_hba\.conf/i.test(String(error?.message ?? ""));
}

export function postgresDownMessage(platform) {
  if (platform === "win32") {
    return "PostgreSQL သည် 127.0.0.1:5432 မှာ နားမထောင်ပါ။ Windows service ကို စစ်ပါ (services.msc သို့မဟုတ် net start postgresql-x64-<version>)။ Setup က service ကို မဖွင့်ပါ။";
  }
  return "PostgreSQL သည် 127.0.0.1:5432 မှာ နားမထောင်ပါ။ Fedora မှာ `sudo systemctl enable --now postgresql` ဖြင့် service ကို စစ်ပါ။ Setup က service ကို မဖွင့်ပါ၊ pg_hba.conf ကို မပြင်ပါ။";
}

export function tcpPasswordAuthMessage() {
  return [
    "TCP password authentication မအောင်မြင်ပါ။",
    "Prisma နှင့် API သည် DATABASE_URL ထဲက 127.0.0.1:5432 TCP connection ကို သုံးသည်။",
    "sudo -u postgres psql ဖြင့် peer authentication အောင်ရုံဖြင့် setup မဆက်ပါ။",
    "Setup က PostgreSQL role၊ password၊ privilege၊ pg_hba.conf ကို မပြင်ပါ။",
    "PostgreSQL ကို သီးခြားပြင်ပါ။ 127.0.0.1/32 အတွက် password method (scram-sha-256 သို့မဟုတ် md5) ထားပါ၊ သုံးမည့် role တွင် password ထားပါ၊ ထို့နောက် PostgreSQL ကို reload လုပ်ပါ။",
    "ထို user နှင့် password ဖြင့် 127.0.0.1:5432 သို့ ဝင်နိုင်မှ setup ကို ပြန် run ပါ။",
  ].join(" ");
}

export function assertResolvedInside(resolvedPath, directory) {
  const relative = path.relative(path.resolve(directory), path.resolve(resolvedPath));
  if (relative === "" || relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new SetupError("pg ကို server/node_modules/pg ထဲကသာ load လုပ်ရမည်။");
  }
}

export function writeNewEnvFile(filePath, contents) {
  const handle = fs.openSync(filePath, "wx", 0o600);
  try {
    fs.writeFileSync(handle, contents);
  } catch (error) {
    fs.closeSync(handle);
    fs.unlinkSync(filePath);
    throw error;
  }
  fs.closeSync(handle);
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    // Windows does not apply POSIX modes to the file ACL.
  }
}

function step(number, message) {
  console.log(`\n[${number}/9] ${message}`);
}

function restoreTerminal() {
  if (process.stdin.isTTY && process.stdin.isRaw) process.stdin.setRawMode(false);
}

function ask(question) {
  const prompt = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    prompt.question(question, (answer) => {
      prompt.close();
      resolve(answer);
    });
  });
}

function askHidden(question) {
  return new Promise((resolve, reject) => {
    if (!process.stdin.isTTY) {
      reject(new SetupError("Password ရိုက်ရန် interactive terminal လိုသည်။"));
      return;
    }
    process.stdout.write(question);
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding("utf8");
    let value = "";
    const finish = (callback) => {
      process.stdin.setRawMode(false);
      process.stdin.pause();
      process.stdin.removeListener("data", onData);
      callback();
    };
    const onData = (chunk) => {
      const text = String(chunk);
      if (text.includes("\u0003")) {
        finish(() => {
          process.stdout.write("\n");
          process.kill(process.pid, "SIGINT");
        });
        return;
      }
      if (text.startsWith("\u001b")) return;
      const newlineAt = text.search(/[\r\n]/);
      if (newlineAt !== -1) {
        value += text.slice(0, newlineAt);
        finish(() => {
          process.stdout.write("\n");
          resolve(value);
        });
        return;
      }
      if (text === "\u007f" || text === "\b") {
        value = value.slice(0, -1);
        return;
      }
      if ([...text].every((character) => character < " ")) return;
      value += text;
    };
    process.stdin.on("data", onData);
  });
}

function spawnChecked(spec, { cwd, env, failure }) {
  const result = spawnSync(spec.command, spec.args, {
    cwd,
    env,
    shell: spec.shell,
    windowsHide: true,
    stdio: "inherit",
  });
  if (result.error) throw new SetupError(redact(result.error.message));
  if (result.status !== 0) throw new SetupError(failure);
}

function readCommandVersion(tool) {
  const spec = commandSpec(tool, ["--version"], process.platform);
  const result = spawnSync(spec.command, spec.args, {
    shell: spec.shell,
    windowsHide: true,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (result.error || result.status !== 0) throw new SetupError(`${tool} မတွေ့ပါ သို့မဟုတ် မအလုပ်လုပ်ပါ။`);
  return result.stdout.trim();
}

function checkTcpPort(port, host = "127.0.0.1") {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host });
    const finish = (open) => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(2000);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
  });
}

function runNpmCi(root, prefix) {
  const spec = commandSpec("npm", ["ci", "--prefix", prefix], process.platform);
  spawnChecked(spec, {
    cwd: root,
    env: childEnv(process.env),
    failure: `${prefix} dependencies install မအောင်မြင်ပါ။`,
  });
}

function runPrisma(root, args) {
  const spec = commandSpec("npx", args, process.platform);
  spawnChecked(spec, {
    cwd: path.join(root, "server"),
    env: childEnv(process.env),
    failure: `prisma ${args.slice(1).join(" ")} မအောင်မြင်ပါ။`,
  });
}

function loadServerModule(root, name, directoryName) {
  const requireFromServer = createRequire(path.join(root, "server", "package.json"));
  const resolved = requireFromServer.resolve(name);
  assertResolvedInside(resolved, path.join(root, "server", "node_modules", directoryName));
  return requireFromServer(name);
}

function parseEnvFile(dotenv, filePath) {
  const text = fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
  return dotenv.parse(text);
}

export function databaseCredentials(url) {
  const match = /^postgres(?:ql)?:\/\/([^@/]*)@/i.exec(url.href);
  if (!match) throw new SetupError("DATABASE_URL တွင် user မရှိပါ။ Migration မလုပ်ပါ။");
  const colon = match[1].indexOf(":");
  const user = decodeUserInfo(colon === -1 ? match[1] : match[1].slice(0, colon));
  const password = colon === -1 ? "" : decodeUserInfo(match[1].slice(colon + 1));
  if (!user) throw new SetupError("DATABASE_URL တွင် PostgreSQL user မရှိပါ။ Migration မလုပ်ပါ။");
  return { user, password };
}

function decodeUserInfo(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    throw new SetupError("DATABASE_URL user သို့မဟုတ် password encoding မမှန်ပါ။ Migration မလုပ်ပါ။");
  }
}

function credentialsFromFile(filePath, dotenv) {
  const parsed = parseEnvFile(dotenv, filePath);
  assertApiPort(parsed.PORT);
  const url = assertAppDatabaseUrl(parsed.DATABASE_URL);
  const credentials = databaseCredentials(url);
  assertJwtSecret(parsed.JWT_SECRET);
  if (!credentials.password) {
    throw new SetupError(`${tcpPasswordAuthMessage()} ရှိပြီးသား server/.env ကို မပြင်ပါ။ Migration မလုပ်ပါ။`);
  }
  return {
    user: credentials.user,
    password: credentials.password,
  };
}

function openClient(Client, { user, password, database }) {
  if (database !== MAINTENANCE_DATABASE && database !== APP_DATABASE) {
    throw new SetupError("Setup သည် database postgres နှင့် myat_kaung ကိုသာ ချိတ်သည်။");
  }
  if (!password) throw new SetupError(tcpPasswordAuthMessage());
  return new Client({
    host: "127.0.0.1",
    port: 5432,
    user,
    password,
    database,
    connectionTimeoutMillis: 5000,
    application_name: "myat-kaung-setup",
  });
}

async function probeMaintenance(Client, credentials) {
  const client = openClient(Client, { ...credentials, database: MAINTENANCE_DATABASE });
  try {
    await client.connect();
    await client.query("SELECT current_user AS role");
  } finally {
    await client.end().catch(() => {});
  }
}

function connectionFailure(error) {
  if (error instanceof SetupError) return error;
  if (isIdentOrPeerError(error) || isPgHbaError(error)) {
    return new SetupError(`${tcpPasswordAuthMessage()} Migration မလုပ်ပါ။`);
  }
  const message = error instanceof Error ? error.message : "PostgreSQL မချိတ်နိုင်ပါ။";
  return new SetupError(`${redact(message)} Migration မလုပ်ပါ။ server/.env ကို မပြင်ပါ။`);
}

async function assertAppDatabaseAccessible(Client, ctx) {
  const client = openClient(Client, { user: ctx.user, password: ctx.password, database: APP_DATABASE });
  try {
    await client.connect();
    const result = await client.query("SELECT current_database() AS name");
    if (result.rows[0]?.name !== APP_DATABASE) {
      throw new SetupError("ချိတ်ထားသော database သည် myat_kaung မဟုတ်ပါ။ Privilege ကို မပြောင်းပါ။ Migration မလုပ်ပါ။");
    }
    const privilege = await client.query(
      "SELECT has_schema_privilege(current_user, nsp.oid, 'CREATE') AS can_create FROM pg_namespace AS nsp WHERE nsp.nspname = 'public'",
    );
    const canCreate = privilege.rows[0]?.can_create;
    const allowed = canCreate === true || canCreate === "t" || canCreate === "true";
    if (privilege.rowCount !== 1) {
      throw new SetupError("public schema မရှိပါ။ Schema ကို မဖန်တီးပါ။ Role၊ password၊ privilege၊ schema ownership ကို မပြင်ပါ။ Database ကို မဖျက်ပါ။ Migration မလုပ်ပါ။");
    }
    if (!allowed) {
      throw new SetupError("public schema ပေါ်တွင် CREATE permission မရှိပါ။ Prisma migration အတွက် လိုအပ်သည်။ Role၊ password၊ privilege၊ schema ownership ကို မပြင်ပါ။ Database ကို မဖျက်ပါ။ Migration မလုပ်ပါ။");
    }
  } catch (error) {
    if (isIdentOrPeerError(error) || isPgHbaError(error) || error instanceof SetupError) throw connectionFailure(error);
    const message = error instanceof Error ? error.message : "PostgreSQL မချိတ်နိုင်ပါ။";
    throw new SetupError(`${redact(message)} Database myat_kaung ကို ဒီ TCP user ဖြင့် မသုံးနိုင်ပါ။ Privilege ကို မပြောင်းပါ။ Migration မလုပ်ပါ။`);
  } finally {
    await client.end().catch(() => {});
  }
}

async function ensureAppDatabase(Client, ctx) {
  if (APP_DATABASE !== "myat_kaung") throw new SetupError("App database အမည် မမှန်ပါ။");
  const client = openClient(Client, { user: ctx.user, password: ctx.password, database: MAINTENANCE_DATABASE });
  let existed = false;
  try {
    try {
      await client.connect();
    } catch (error) {
      throw connectionFailure(error);
    }
    const found = await client.query(LOOKUP_APP_DATABASE_SQL, [APP_DATABASE]);
    if (found.rowCount > 0) {
      existed = true;
    } else {
      const privileges = await client.query(ROLE_PRIVILEGE_SQL);
      if (!canCreateDatabase(privileges.rows[0])) {
        throw new SetupError("Database myat_kaung မရှိပါ။ လက်ရှိ role တွင် CREATEDB သို့မဟုတ် superuser မရှိပါ။ Role၊ password၊ privilege၊ pg_hba.conf ကို မပြင်ပါ။ Migration မလုပ်ပါ။");
      }
      try {
        await client.query(CREATE_APP_DATABASE_SQL);
      } catch (error) {
        if (!isDuplicateDatabaseError(error)) throw error;
        existed = true;
      }
      if (!existed) console.log("Database myat_kaung ကို ဖန်တီးပြီးပါပြီ။");
    }
  } finally {
    await client.end().catch(() => {});
  }
  await assertAppDatabaseAccessible(Client, ctx);
  if (existed) console.log("Database myat_kaung ရှိပြီးသားဖြစ်သည်။ မဖျက်ပါ၊ မပြန်ဆောက်ပါ။");
}

async function createEnv(filePath, Client) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new SetupError("server/.env မရှိပါ။ Password ရိုက်ထည့်ရန် interactive terminal လိုသည်။ ဖိုင်ကို မရေးပါ။");
  }
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const user = (await ask("PostgreSQL user [postgres]: ")).trim() || "postgres";
    const password = await askHidden("PostgreSQL password: ");
    if (!password) {
      if (attempt < 3) {
        console.log("TCP password လိုသည်။ server/.env ကို မရေးသေးပါ။");
        continue;
      }
      throw new SetupError(`${tcpPasswordAuthMessage()} server/.env ကို မရေးပါ။`);
    }
    try {
      await probeMaintenance(Client, { user, password });
      writeGeneratedEnv(filePath, { user, password });
      console.log("server/.env ကို အသစ်ရေးပြီးပါပြီ။ JWT_SECRET ကို ဖိုင်ထဲမှာသာ ထားသည်။");
      return;
    } catch (error) {
      if (error instanceof SetupError) throw error;
      if (error?.code === "EEXIST") {
        throw new SetupError("server/.env သည် ရေးနေစဉ် ပေါ်လာသည်။ ရှိပြီးသားဖိုင်ကို မအစားထိုးပါ။");
      }
      if (isPgHbaError(error) || isIdentOrPeerError(error)) {
        throw new SetupError(`${tcpPasswordAuthMessage()} server/.env ကို မရေးပါ။`);
      }
      if (isInvalidPasswordError(error) && attempt < 3) {
        console.log("Password မမှန်ပါ။ server/.env ကို မရေးသေးပါ။");
        continue;
      }
      const message = error instanceof Error ? error.message : "PostgreSQL မချိတ်နိုင်ပါ။";
      throw new SetupError(`${redact(message)} server/.env ကို မရေးပါ။`);
    }
  }
  throw new SetupError("Password မမှန်ပါ။ server/.env ကို မရေးပါ။");
}

function writeGeneratedEnv(filePath, { user, password }) {
  const jwtSecret = generateJwtSecret();
  const contents = renderEnvFile({
    databaseUrl: buildDatabaseUrl({ user, password, database: APP_DATABASE }),
    testDatabaseUrl: buildDatabaseUrl({ user, password, database: TEST_DATABASE_NAME }),
    jwtSecret,
  });
  writeNewEnvFile(filePath, contents);
}

function killChild(child) {
  if (!child?.pid) return;
  const spec = killSpec(child.pid, process.platform);
  if (process.platform === "win32") {
    spawnSync(spec.command, spec.args, { windowsHide: true, stdio: "ignore", shell: false });
    return;
  }
  try {
    process.kill(spec.pid, spec.signal);
  } catch {
    try {
      process.kill(child.pid, "SIGTERM");
    } catch {
      // The child has already exited.
    }
  }
}

function killAll() {
  for (const child of children) killChild(child);
}

function waitForUnixChildren() {
  spawnSync(process.execPath, ["-e", "Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500)"], {
    stdio: "ignore",
    windowsHide: true,
  });
  for (const child of children) {
    if (child.exitCode === null && child.signalCode === null) {
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {
        try {
          process.kill(child.pid, "SIGKILL");
        } catch {
          // The child has already exited.
        }
      }
    }
  }
}

function shutdown(exitCode) {
  if (stopping) return;
  stopping = true;
  restoreTerminal();
  killAll();
  if (process.platform !== "win32" && children.length > 0) waitForUnixChildren();
  process.exit(exitCode);
}

function watchChild(name, child) {
  child.on("error", (error) => {
    console.error(redact(`${name} မစတင်နိုင်ပါ: ${error.message}`));
    console.error("API နှင့် Web နှစ်ခုလုံးကို ရပ်ပါမည်။");
    shutdown(1);
  });
  child.on("exit", (code, signal) => {
    if (stopping) return;
    console.error(`${name} ရပ်သွားသည် (code ${code ?? "null"}, signal ${signal ?? "none"})။ API နှင့် Web နှစ်ခုလုံးကို ရပ်ပါမည်။`);
    shutdown(typeof code === "number" && code !== 0 ? code : 1);
  });
}

function spawnDev(root, prefix) {
  const spec = devServerSpec(prefix, process.platform);
  const child = spawn(spec.command, spec.args, {
    cwd: root,
    env: childEnv(process.env),
    stdio: "inherit",
    shell: spec.shell,
    windowsHide: true,
    detached: spec.detached,
  });
  children.push(child);
  watchChild(prefix === "server" ? "API" : "Web", child);
  return child;
}

function browserOpenSpec(platform) {
  const url = "http://localhost:5173";
  if (platform === "win32") return { command: "cmd.exe", args: ["/c", "start", "", url] };
  return { command: "xdg-open", args: [url] };
}

function openSetupBrowser() {
  const spec = browserOpenSpec(process.platform);
  let child;
  try {
    child = spawn(spec.command, spec.args, {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
      shell: false,
    });
  } catch (error) {
    console.error(redact(error instanceof Error ? error.message : String(error)));
    console.error("Browser မဖွင့်နိုင်ပါ။ http://localhost:5173 ကို ကိုယ်တိုင် ဖွင့်ပါ။");
    return;
  }
  child.on("error", (error) => {
    console.error(redact(error.message));
    console.error("Browser မဖွင့်နိုင်ပါ။ http://localhost:5173 ကို ကိုယ်တိုင် ဖွင့်ပါ။");
  });
  child.on("exit", (code) => {
    if (stopping || code === 0 || code === null) return;
    console.error("Browser မဖွင့်နိုင်ပါ။ http://localhost:5173 ကို ကိုယ်တိုင် ဖွင့်ပါ။");
  });
  child.unref();
}

async function waitUntilDevServersReady() {
  const deadline = Date.now() + 120_000;
  while (!stopping && Date.now() < deadline) {
    const [apiUp, webUp] = await Promise.all([checkTcpPort(4000), checkTcpPort(5173)]);
    if (apiUp && webUp) return true;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return false;
}

async function startDevServers(root) {
  const apiOpen = await checkTcpPort(4000);
  const webOpen = await checkTcpPort(5173);
  if (apiOpen || webOpen) {
    const ports = [apiOpen ? "4000" : null, webOpen ? "5173" : null].filter(Boolean).join(" နှင့် ");
    throw new SetupError(`Port ${ports} ကို အသုံးပြုနေပြီးဖြစ်သည်။ API နှင့် Web ကို မစတင်ပါ။`);
  }
  spawnDev(root, "server");
  spawnDev(root, "web");
  console.log("\nAPI: http://127.0.0.1:4000");
  console.log("Web: http://localhost:5173");
  console.log("ပထမ Admin ကို browser မှာ ဖန်တီးပါ။ Ctrl+C နှိပ်လျှင် API နှင့် Web နှစ်ခုလုံး ရပ်ပါမည်။");
  const ready = await waitUntilDevServersReady();
  if (stopping) return;
  if (!ready) {
    console.error("API နှင့် Web နှစ်ခုလုံး မစတင်သေးပါ။ Browser ကို မဖွင့်ပါ။ http://localhost:5173 ကို ကိုယ်တိုင် ဖွင့်ပါ။");
  } else {
    openSetupBrowser();
  }
  await new Promise(() => {});
}

async function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const envPath = path.join(root, "server", ".env");
  process.on("SIGINT", () => {
    console.log("\nAPI နှင့် Web ကို ရပ်ပါမည်။");
    shutdown(130);
  });
  process.on("SIGTERM", () => shutdown(143));

  try {
    console.log("ရှိပြီးသား database ကို မဖျက်ပါ။ myat_kaung မရှိမှသာ ဖန်တီးပါမည်။ myat_kaung_test ကို မဖန်တီးပါ။");
    step(1, "Node/npm စစ်နေသည်");
    assertSupportedNode(process.version);
    if (process.platform !== "win32" && typeof process.getuid === "function" && process.getuid() === 0) {
      throw new SetupError("root အဖြစ် setup မလုပ်ပါနှင့်။ သာမန် user အဖြစ် ပြန် run ပါ။");
    }
    const npmVersion = readCommandVersion("npm");
    assertNpmVersion(npmVersion);
    console.log(`Node ${process.version}, npm ${npmVersion}`);

    step(2, "PostgreSQL port စစ်နေသည်");
    if (!(await checkTcpPort(5432))) throw new SetupError(postgresDownMessage(process.platform));
    console.log("PostgreSQL သည် 127.0.0.1:5432 မှာ လက်ခံနေသည်။");

    if (process.env.NODE_ENV === "production") {
      throw new SetupError("NODE_ENV=production ဖြစ်နေသည်။ Production ပတ်ဝန်းကျင်တွင် setup မလုပ်ပါ။ Dependencies၊ database၊ .env၊ migration၊ API နှင့် Web ကို မထိဘဲ ရပ်ထားသည်။");
    }

    step(3, "server dependencies install လုပ်နေသည်");
    runNpmCi(root, "server");
    step(4, "web dependencies install လုပ်နေသည်");
    runNpmCi(root, "web");

    const pg = loadServerModule(root, "pg", "pg");
    if (typeof pg.Client !== "function") throw new SetupError("server/node_modules/pg မှ Client မတွေ့ပါ။");
    const dotenv = loadServerModule(root, "dotenv", "dotenv");

    step(5, "server/.env စစ်နေသည်");
    if (fs.existsSync(envPath)) {
      console.log("ရှိပြီးသား server/.env ကို မပြင်ပါ။");
      credentialsFromFile(envPath, dotenv);
    } else {
      await createEnv(envPath, pg.Client);
    }
    const ctx = credentialsFromFile(envPath, dotenv);

    step(6, "database myat_kaung စစ်နေသည်");
    await ensureAppDatabase(pg.Client, ctx);

    credentialsFromFile(envPath, dotenv);
    step(7, "Prisma Client generate လုပ်နေသည်");
    runPrisma(root, PRISMA_GENERATE_ARGS);
    credentialsFromFile(envPath, dotenv);
    step(8, "Prisma migrate deploy လုပ်နေသည်");
    runPrisma(root, PRISMA_MIGRATE_ARGS);

    step(9, "API နှင့် Web စတင်နေသည်");
    await startDevServers(root);
  } catch (error) {
    restoreTerminal();
    console.error(redact(error instanceof Error ? error.message : String(error)));
    if (!(error instanceof SetupError) && error instanceof Error && error.stack) console.error(redact(error.stack));
    killAll();
    process.exit(1);
  }
}

if (isDirectRun(process.argv[1], import.meta.url)) {
  main();
}

export const constants = {
  APP_DATABASE,
  TEST_DATABASE_NAME,
  LOOKUP_APP_DATABASE_SQL,
  CREATE_APP_DATABASE_SQL,
  PRISMA_GENERATE_ARGS,
  PRISMA_MIGRATE_ARGS,
};
