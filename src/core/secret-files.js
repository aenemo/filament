// @ts-check
// What holds a secret by its name: the folders that sign the person in elsewhere, which another machine's agents never
// reach here (http/admin/remote.js `agentFolderRefusal`), and the files a copy sent to another machine leaves out
// (adapters/git/send.js, the remote plan's cp-send) with those folders, where its repository does not track them. By
// names — and by a private key's header (`privateKeyIn`) in the first lines of a file, which its caller reads: nothing
// is read here.
import { AGENT_SIGN_INS } from "./catalogues.js";

/** The coding agents' sign-in folders, as the catalogue declares them (`~/.config/cursor`), each once, as their names. */
const AGENT_FOLDERS = [...new Set(AGENT_SIGN_INS.flatMap((a) => a.signInFolders.folders).map((f) => f.replace(/^~\//, "").toLowerCase()))].map((f) => f.split("/"));

/**
 * The folders that hold what signs the person in elsewhere — keys, tokens, a cloud's or a coding agent's credentials, a
 * keyring, a browser's cookies —, each as the names of its path from a home folder (or from AppData, Library). `.netrc`,
 * `.npmrc`, `.git-credentials`, `.pypirc` and `.vault-token` are files in the home folder itself, which the fence refuses
 * whole; in a project they are `secretFileOf`'s. The coding agents' are each the catalogue's (core/catalogues.js
 * `signInFolders`), declared beside the agent.
 */
export const CREDENTIAL_FOLDERS = Object.freeze([
  // Keys, and the clouds' and clusters' sign-ins: Google Cloud's and Docker's on Windows under AppData's Roaming (the
  // f-fence2 hunt's).
  [".ssh"], [".gnupg"], [".password-store"], [".aws"], [".azure"], [".config", "gcloud"], ["appdata", "roaming", "gcloud"], [".kube"], [".docker"],
  ["appdata", "roaming", "docker"], ["appdata", "roaming", "docker desktop"], [".terraform.d"], [".oci"], [".config", "doctl"],
  // The coding agents' sign-ins.
  ...AGENT_FOLDERS,
  // The forges' tokens: GitHub's CLI on Windows keeps its own under AppData's Roaming.
  [".config", "gh"], ["appdata", "roaming", "github cli"], ["appdata", "roaming", "gh"], [".config", "git"], [".config", "configstore"],
  // The package registries' tokens.
  [".gem"], [".cargo"], [".m2"], [".gradle"], ["appdata", "roaming", "nuget"],
  // The hosts' command lines.
  [".fly"], [".wrangler"], [".supabase"], [".config", "op"],
  // The system's keyrings and the browsers' profiles, whose cookies sign the person in.
  [".local", "share", "keyrings"], ["library", "keychains"], ["microsoft", "credentials"], ["microsoft", "protect"],
  ["google", "chrome"], [".config", "google-chrome"], [".config", "chromium"], ["microsoft", "edge"], [".mozilla"], ["mozilla", "firefox"],
]);

/**
 * The credentials folder a path's names are at or under, as `CREDENTIAL_FOLDERS` names it ("" for none), compared
 * without case as Windows and macOS name a folder. @param {string} path  either separator
 */
export const credentialFolderOf = (path) => credentialFoldersOf(path)[0] || "";

/** Every credentials folder a path's names are at or under, as `credentialFolderOf` finds one. @param {string} path */
const credentialFoldersOf = (path) => {
  const names = String(path ?? "").toLowerCase().split(/[\\/]+/);
  return CREDENTIAL_FOLDERS.filter((c) => names.some((_, i) => c.every((n, j) => names[i + j] === n))).map((c) => c.join("/"));
};

/**
 * Files a secret is kept in by their names: an environment's, however its name goes on (`.env.local`, `.env-production`,
 * `.env_local`), Wrangler's `.dev.vars`, a registry's or a host's token (Yarn's `.yarnrc`, NuGet's config, an SFTP
 * extension's `sftp.json`), a secrets file, a cloud's or a coding agent's credentials (a service account's key,
 * Firebase's admin key, AWS's `credentials.csv`, Azure Functions' `local.settings.json`), a saved sign-in (`token.json`,
 * `auth.json`), a cluster's `kubeconfig`, Android's signing passwords (`key.properties`), MySQL's client password
 * (`.my.cnf`), a private key, whatever follows its name (`id_rsa_work`), a deploy key.
 */
const SECRET_NAMES =
  /^(?:\.env(?:[._-].+)?|\.envrc|\.dev\.vars(?:\..+)?|settings\.local\.json|local\.settings\.json|\.npmrc|\.yarnrc(?:\.yml)?|\.pypirc|nuget\.config|sftp\.json|application_default_credentials\.json|\.netrc|_netrc|\.git-credentials|\.htpasswd|\.vault-token|\.pgpass|\.my\.cnf|\.?credentials(?:\.json|\.toml|\.csv)?|secrets\.(?:json|ya?ml|toml)|client_secret.*\.json|service[_-]?account(?:[_-]?key)?\.json|.*firebase-adminsdk.*\.json|token\.json|auth\.json|\.?kubeconfig(?:\.ya?ml)?|key\.properties|id_(?:rsa|dsa|ecdsa|ed25519)(?:[_.-].*)?|[\w.-]*deploy[_-]?key)$/i;
/** …and by their kinds: an environment's, keys, certificates with their keys, key stores, password vaults, a cloud's state, a VPN's profile. */
const SECRET_KINDS = /\.(?:env|pem|key|p12|pfx|p8|keystore|jks|kdbx|ppk|ovpn|tfstate(?:\.backup)?|tfvars(?:\.json)?)$/i;
/** What only shows the shape of a secret's file: `.env.example`, `.env-example`, a public key. */
const SHAPE_ONLY = /\.(?:example|sample|template|dist|defaults|pub)$|^\.env[_-](?:example|sample|template|dist|defaults)$/i;
/** A private key's first line, as PEM, OpenSSH and PGP write it. */
const PRIVATE_KEY = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/;

/**
 * Whether a file's first lines, as its caller read them, hold a private key's header (`-----BEGIN … PRIVATE KEY-----`):
 * a key under a name that says nothing, or a cloud's service account as JSON. @param {string} head
 */
export const privateKeyIn = (head) => PRIVATE_KEY.test(String(head ?? ""));
/**
 * The credentials folders that, in a project, hold its settings rather than a sign-in: a coding agent's, as the catalogue
 * says (`signInFolders.projects`: Claude Code's commands, agents and settings, Cursor's rules and hooks), and Cargo's
 * (`config.toml`). Their secrets' files are held back by their names (`credentials.toml`, `.credentials.json`,
 * `auth.json`, the person's own `settings.local.json`), and any other credentials folder in them as anywhere.
 */
const PROJECT_SETTINGS = new Set([".cargo", ...AGENT_SIGN_INS.flatMap((a) => a.signInFolders.projects || []).map((p) => p.toLowerCase())]);

/**
 * Why a file of a project is held back from a copy sent to another machine, by its path's names, in words; "" where it
 * is not: in a credentials folder (`credentialFolderOf`) but a project's settings' (`PROJECT_SETTINGS`), or a secret's
 * file by its name or kind (`.env`, `prod.env`, `.npmrc`, `id_ed25519`, `*.pem`). What shows only a secret's shape
 * (`.env.example`, `id_ed25519.pub`) goes.
 * @param {string} path  relative to the project, either separator
 */
export function secretFileOf(path) {
  const names = String(path ?? "").split(/[\\/]+/).filter(Boolean);
  const name = names.at(-1) || "";
  const folder = credentialFoldersOf(names.join("/")).find((f) => !PROJECT_SETTINGS.has(f));
  if (folder) return `in a credentials folder (${folder})`;
  if (SHAPE_ONLY.test(name)) return "";
  return SECRET_NAMES.test(name) || SECRET_KINDS.test(name) ? "a secret's file by its name" : "";
}

/**
 * The package caches among the credentials folders: their sources and settings are read, their sign-ins kept
 * (`keptPastOf`) — a secret's file by its name, and these by theirs: Maven's settings, Gradle's properties.
 */
const READ_THROUGH = new Map([[".cargo", null], [".gem", null], [".m2", /^settings(?:-security)?\.xml$/i], [".gradle", /^gradle\.properties$/i]]);

/**
 * What a read past its working folder keeps the person's own agent out of outside Full access, by a path's names (the
 * owner's of 12-19: a read lands anywhere, but a key read in Read-only or Edit could leave with the agent's next fetch):
 * the credentials folder it is in (`credentialFolderOf`) — in a package cache, only its sign-ins; a coding agent's or
 * Cargo's only as the home folder's own, another project's being its settings (`PROJECT_SETTINGS`) —, else `SECRET_FILE`
 * for a secret's file by its name (`~/.netrc`, another project's `.env`); "" for none.
 * @param {string} path  whole, either separator @param {string} home  the home folder, whole
 */
export function keptPastOf(path, home) {
  const names = String(path ?? "").split(/[\\/]+/).filter(Boolean);
  const name = names.at(-1) || "";
  const secret = !SHAPE_ONLY.test(name) && (SECRET_NAMES.test(name) || SECRET_KINDS.test(name));
  const homeNames = String(home ?? "").toLowerCase().split(/[\\/]+/).filter(Boolean);
  /** Whether the path is in `folder` as the home folder's own. @param {string} folder */
  const atHome = (folder) => [...homeNames, ...folder.split("/")].every((n, i) => names[i]?.toLowerCase() === n);
  const folder = credentialFoldersOf(names.join("/")).find((f) => !PROJECT_SETTINGS.has(f) || atHome(f)) || "";
  if (folder && (!READ_THROUGH.has(folder) || secret || !!READ_THROUGH.get(folder)?.test(name))) return folder;
  return secret ? SECRET_FILE : "";
}

/** What `keptPastOf` says of a secret's file by its name. */
export const SECRET_FILE = "secret-file";

/**
 * The line a patch Filament hands an agent names what it holds back in (app/sessions/changes-view.js `heldBack`), as a
 * copy sent to another machine names what stays here: each file by its name and why, none of its lines.
 * @param {readonly { name: string, why: string }[]} held
 */
export const heldLine = (held) =>
  `(Filament: ${held.length === 1 ? "1 file held back for a secret it holds, none of its" : `${held.length} files held back for the secrets they hold, none of their`} lines shown here: ${held
    .slice(0, 20)
    .map((h) => `${h.name} (${h.why})`)
    .join("; ")}${held.length > 20 ? `; and ${held.length - 20} more` : ""}.)`;
