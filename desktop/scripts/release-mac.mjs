import { execFileSync } from "node:child_process";
import { access, copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

// Publishes a macOS release: zip + dmg + EdDSA-signed appcast.xml, which is
// the feed packaged apps poll (SUFeedURL -> releases/latest/download/appcast.xml).
// Usage (from desktop/):
//   node scripts/release-mac.mjs             build assets must already exist in dist/
//   node scripts/release-mac.mjs --dry-run   generate appcast, skip publishing
//   node scripts/release-mac.mjs --local-feed <url-prefix>
//                                            test-only: generate an appcast whose
//                                            enclosures point at <url-prefix>, exit

const root = process.cwd();
const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const localFeedIndex = args.indexOf("--local-feed");
const localFeedPrefix = localFeedIndex >= 0 ? args[localFeedIndex + 1] : null;
if (localFeedIndex >= 0 && !localFeedPrefix) {
  throw new Error("--local-feed needs a URL prefix, e.g. --local-feed http://127.0.0.1:8765/");
}

const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
const version = pkg.version;
const tag = `v${version}`;
const repo = "RopeHuo/assay";
const releaseNotes = join(root, "release-notes", `${tag}.md`);
const feedUrl = `https://github.com/${repo}/releases/latest/download/appcast.xml`;
const downloadPrefix = localFeedPrefix ?? `https://github.com/${repo}/releases/download/${tag}/`;
const archiveDir = join(root, "dist", "sparkle", localFeedPrefix ? `${version}-local` : version);
const keyFile = resolve(
  process.env.SPARKLE_ED_KEY_FILE ?? join(homedir(), ".config", "assay", "sparkle-ed25519.key"),
);

const zipName = `assay-${version}-arm64-mac.zip`;
const zip = join(root, "dist", zipName);
const dmg = join(root, "dist", `assay-${version}-arm64.dmg`);
const appcast = join(archiveDir, "appcast.xml");

await mustExist(zip, "Run `pnpm dist:mac` first.");
await mustExist(keyFile, "Sparkle private key is missing. Set SPARKLE_ED_KEY_FILE or create ~/.config/assay/sparkle-ed25519.key.");
if (!localFeedPrefix) {
  await mustExist(dmg, "Run `pnpm dist:mac` first.");
  await mustExist(releaseNotes, `Write release-notes/${tag}.md first.`);
}
const hasNotes = await exists(releaseNotes);

await rm(archiveDir, { recursive: true, force: true });
await mkdir(archiveDir, { recursive: true });
await copyFile(zip, join(archiveDir, zipName));
if (hasNotes) {
  await copyFile(releaseNotes, join(archiveDir, `assay-${version}-arm64-mac.md`));
}

// Carry the previous feed forward so older appcast items stay valid as
// delta bases / history for clients on older versions.
try {
  const response = await fetch(feedUrl);
  if (response.ok) {
    await writeFile(appcast, await response.text());
    console.log("Using the previous appcast as the update base.");
  } else if (response.status !== 404) {
    throw new Error(`Could not fetch the previous appcast (${response.status}).`);
  }
} catch (error) {
  if (error instanceof TypeError) {
    throw new Error(`Could not fetch the previous appcast: ${error.message}`);
  }
  throw error;
}

const generateArgs = [
  "exec",
  "electron-sparkle-updater",
  "generate-appcast",
  archiveDir,
  "--ed-key-file",
  keyFile,
  "--download-url-prefix",
  downloadPrefix,
];
if (hasNotes) generateArgs.push("--embed-release-notes");
if (!localFeedPrefix) generateArgs.push("--repo", repo, "--tag-prefix", "v");
execFileSync("pnpm", generateArgs, { cwd: root, stdio: "inherit" });

const xml = await readFile(appcast, "utf8");
if (!xml.includes(`<sparkle:version>${version}</sparkle:version>`)) {
  throw new Error(`The appcast does not contain version ${version}.`);
}
if (!xml.includes("sparkle:edSignature=")) {
  throw new Error("The appcast has no EdDSA signature.");
}

console.log(`\nAppcast ready: ${appcast}`);

if (localFeedPrefix) {
  console.log(`Local feed enclosures point at ${downloadPrefix}`);
  console.log(`Serve ${archiveDir} over HTTP and launch the previous build with ASSAY_SPARKLE_FEED_URL=${downloadPrefix}appcast.xml`);
  process.exit(0);
}

const assets = [zip, dmg, appcast];
if (dryRun) {
  console.log("\nDry run. Assets that would be published:");
  for (const asset of assets) console.log(`  ${asset}`);
  process.exit(0);
}

execFileSync("git", ["fetch", "origin", "main"], { cwd: root, stdio: "ignore" });
const head = git(["rev-parse", "HEAD"]);
const remote = git(["rev-parse", "origin/main"]);
if (head !== remote) {
  throw new Error("main is not pushed. Push the release commit before publishing so the tag points at it.");
}

if (ghReleaseExists(tag)) {
  console.log(`\nUploading assets to existing release ${tag}.`);
  execFileSync("gh", ["release", "upload", tag, ...assets, "--repo", repo], { cwd: root, stdio: "inherit" });
  execFileSync("gh", ["release", "edit", tag, "--repo", repo, "--draft=false", "--latest"], { cwd: root, stdio: "inherit" });
} else {
  console.log(`\nCreating draft release ${tag}.`);
  execFileSync(
    "gh",
    [
      "release", "create", tag, ...assets,
      "--repo", repo,
      "--title", tag,
      "--notes-file", releaseNotes,
      "--target", head,
      "--draft",
    ],
    { cwd: root, stdio: "inherit" },
  );
  execFileSync("gh", ["release", "edit", tag, "--repo", repo, "--draft=false", "--latest"], { cwd: root, stdio: "inherit" });
}

console.log(`\nPublished ${tag}.`);
console.log(`https://github.com/${repo}/releases/tag/${tag}`);
console.log(`Feed: ${feedUrl}`);

async function mustExist(path, hint) {
  if (!(await exists(path))) throw new Error(`${path} is missing. ${hint}`);
}

async function exists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

function ghReleaseExists(tag) {
  try {
    execFileSync("gh", ["release", "view", tag, "--repo", repo], { cwd: root, stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function git(args) {
  return execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
}
