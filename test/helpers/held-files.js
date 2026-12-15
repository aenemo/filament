// @ts-check
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";

/** Hold Windows files with no sharing until the caller releases them. @param {string[]} files */
export async function holdFiles(files) {
  const script = [
    "$ErrorActionPreference = 'Stop'",
    "$held = foreach ($path in (ConvertFrom-Json $env:HELD_FILES)) { [IO.File]::Open($path, 'Open', 'Read', 'None') }",
    "[Console]::WriteLine('ready')",
    "[void][Console]::ReadLine()",
    "foreach ($file in $held) { $file.Dispose() }",
  ].join("\n");
  const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
    env: { ...process.env, HELD_FILES: JSON.stringify(files) },
    windowsHide: true,
    stdio: ["pipe", "pipe", "inherit"],
  });
  const closed = once(child, "close");
  const ready = once(createInterface({ input: child.stdout }), "line");
  const release = async () => {
    child.stdin.end();
    await closed;
  };
  try {
    if ((await Promise.race([ready, closed]))[0] !== "ready") throw new Error("could not hold the files");
    return release;
  } catch (err) {
    await release();
    throw err;
  }
}
