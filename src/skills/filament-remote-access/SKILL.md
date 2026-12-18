---
name: filament-remote-access
description: Load it when the person asks to reach Filament from elsewhere, to pair a machine, phone or browser, to sign a device out, or why one cannot get in. It covers reaching a Filament from another machine, a phone or a browser: pairing with a code or a link (`filament pair`, `filament connect`, `filament open`), the ways in (local network, Tailscale, an SSH tunnel) and their switches, the network certificate, devices with their scopes and expiry, signing one out, and the owner key with Programs on this computer.
---

# Reaching Filament from elsewhere

Once paired, what one machine does on another (the desk, Run on, agents, commands and models there, and the grants on
each machine's card): the skill **filament-machines**. A server, a cloud VM, a Windows host or a Mac with no one at
it, set up, kept running and updated: the skill **filament-servers**.

## In five lines

1. One Filament per computer holds that computer's projects, keys, sign-ins and chats. Another machine's app, browser
   or command line only shows and drives it: a chat, its agents and its terminal stay where that Filament runs.
2. Pairing makes a **device**: a code good for 5 minutes and one claim, made on the machine being reached.
3. While the desktop app runs, Filament refuses pairing codes and loosened settings from a shell (they need the app's
   own press). Say where the switch is; never try to work around the refusal.
4. The owner key (`owner.key`), a device token and a pairing code each let whoever holds one in: print, copy or pass
   one on, or put it on a command line or in an environment variable, only when the person asks for that.
5. Pair, revoke, forget and sign out only when the person asked for that very thing.

## Pairing

- **On the machine being reached**: Settings › Remote access › **Pair with a code**, its **New code** row: **Full** or
  **View-only**, then **Make a code**. Or `filament pair [--view]`, run on that machine (never with `--machine`). While
  the Filament app runs, `filament pair` is refused: the code is made in the app.
- The code reads `XXXX-XXXX`. Five wrong guesses from one address, or 20 from anywhere, within 5 minutes lock pairing
  for 5 minutes. **Codes open** lists codes made elsewhere, with **Close it**.
- Each way in gets its own link with a QR code: the tailnet one (`https://<machine>.<tailnet>.ts.net/ui/pair.html#code=…`,
  no warning on a phone) and the network one (`https://<ip>:20343/ui/pair.html#code=…&fp=…`, a certificate warning
  first: compare its SHA-256 fingerprint with the one shown).
- **On the other side**: open the link in a browser; or `filament connect <link>`, or
  `filament connect <address> <code> [--fingerprint <SHA-256>] [--name <this device>]` (`--code <code>` names the code
  as a flag); or in the desktop app, Settings › Remote access › **Add a machine…** (paste the link, or the address and
  code, **Continue**, **Pair**). A machine reached only over SSH is added as `ssh://host`, with no code.
- `filament connect` keeps the token in `remotes.json` of this machine's data folder, never says it, and trusts only
  the certificate the link names. An address with no scheme is https, except a loopback one (an SSH tunnel), which is
  http. Plain http from another machine never carries a code or a token. Then any command goes there with
  `--machine <name>`: `filament status --machine Studio`.
- **This computer's own browser**: `filament open [console] [--no-open]` pairs it at `filament-<12 hex>.localhost`.
  Safari cannot open that name: use Chrome, Firefox, Edge or the app. While the app runs, the tray's **Open in
  browser** does it.
- **This machine** on the page says the name another machine shows for it as it pairs.

## Ways in

Filament listens on this computer alone at first (`127.0.0.1` and `[::1]`, port 20300). Model endpoints, MCP and hooks
stay there whatever is switched on.

| Way | Switch (Settings › Remote access) and setting path | What it needs |
| --- | --- | --- |
| Local network | **Reach this machine on my network** · `server.lan.enabled` (**Port** `server.lan.port`, 20343) | Windows: the **Windows Firewall** row's **Allow** (an administrator prompt; a Public network made Private first). Mac: Allow at macOS's prompt. Linux: open the TCP port (ufw, firewalld). |
| Tailscale | **Share on my tailnet** · `server.tailscale.serve`; **Trust my own tailnet login** · `server.tailscale.trustOwnLogin` | Tailscale installed and signed in, MagicDNS and HTTPS on in the tailnet's DNS page; on Linux maybe `sudo tailscale set --operator=$USER`. Trusted login lets the person's own tailnet login in unpaired; others still pair. |
| SSH tunnel | nothing to switch | `ssh -L 20300:127.0.0.1:20300 you@machine`, then `http://127.0.0.1:20300` (pair with `filament open --no-open` there). Every program on the client can use the tunnel's port. |

- The network certificate (**Certificate**, with its fingerprint and addresses) is self-signed, lasts 825 days and
  renews itself with the same key, so paired devices carry on. **Certificate key** › **New key…** makes everyone
  paired over the network pair again.
- The desk tries this computer, then the home network, then the tailnet, then an SSH tunnel, then an internet address,
  and moves back to a better way after 30 s idle.
- `filament settings get server.lan.enabled` reads a switch; `filament status --json` says `network` and `tailnet`.
  Setting one from a shell is refused while the app runs: tell the person the switch's place.
- A new machine with nothing installed: Settings › Remote access › **Set up over SSH…** (skill **filament-servers**).

## Machine map

On the local desktop, open **Settings** › **Remote access** › **Machine map**. **Refresh** checks paired machines on demand.
Select one or more full pairings and choose **Review links**. Only **Allow agents** changes access, separately on each
machine. **Add a machine** opens the usual pairing flow. Older devices without a machine ID stay in the list.
Run `filament desk map --json` locally for saved desktop links and incoming permissions without contacting peers.

## Thread views

The owner of a machine running a remote thread can approve a request in **Settings** › **Remote access** › **Thread views**.
Check the thread, the requesting device and the machine it connects through. **Allow 15 minutes** shares the thread’s
messages and replies. **Deny** declines a request and **End view** stops an active view. Access ends on restart.
Both full and view-only devices paired with the machine that started the thread can ask. Each device, including
the CLI, needs its own approval. See **filament-threads** for the commands.

## Devices

- Scopes: **Full** (drives as the person), **View-only** (reads alone), an **agents' device** (another machine's
  agents, never paired by a code; skill **filament-machines**), and a browser on this computer paired by
  `filament open`.
- A View-only device's page offers no button that writes, the Library's included. What is set still shows (a row's
  words, a tick, a field), and the page refuses a change to it in its own words. A device made view-only while its page
  is open loses those buttons at once.
- Settings › Remote access lists **Machines** (a card each) and **Browsers and command lines**; each device line says
  its kind, scope, when and where last seen, and its expiry.
- `filament devices [list | revoke <device> | rename <device> <name>]` (by name or id; `--json` gives `expiresAt`).
- A person's device expires after **90 days unused**; each use resets it. An agents' device never expires.
- **Revoke** stops its token at once and closes its terminal and live view; on a machine's card it also signs out that
  machine's app and agents. **This device** › **Sign out** signs a browser out; `filament disconnect <machine>` signs
  this command line's own device out of a machine and forgets it (an agents' device goes by **Revoke** on that
  machine, or **Forget** while it does not answer); `filament machines [--json]` lists those it is connected to and
  the agents' devices the desktop app keeps.

## The owner key, and Programs on this computer

- Each start writes `owner.key` into the data folder (this account alone reads it) and removes it on stop. The
  `filament` command line, the desktop app and Filament's own calls send it; app windows carry a session instead.
- **Programs on this computer** (`server.loopbackTrust`): **Owner key** (`token`, the default) lets in only callers
  that hold the key; **Any program** (`legacy`) lets every program and account on this computer in. **Calls without
  the owner key** names the programs that called without it, and `filament doctor` warns on `legacy`. Only this
  computer changes it, and while the app runs only its window.
- Without the key a program gets 403 from the admin API, and the harness sends a browser to the pairing page.

## Common problems

- **A certificate warning**: compare the SHA-256 fingerprint with Settings › Remote access › **Certificate** there; a
  different one means something else answered.
- **The network way fails on Windows**: the network is Public: make it Private, then **Allow**.
- **Signed out after a while**: 90 days unused; pair again.
- **Locked out of pairing**: five minutes after the wrong codes.
- **A changed host key over SSH**: check it, then `ssh-keygen -R <host>`.
- **`filament pair` refused**: the app runs there; make the code in its Settings › Remote access.
- **A program gets 403 here**: it calls without the owner key; **Calls without the owner key** names it.

## Commands

| Command | Reads only? |
| --- | --- |
| `filament machines [--json]`, `filament devices [list] [--json]`, `filament status --machine <name>` | yes |
| `filament pair [--view]` (on the machine reached; refused while its app runs) | no |
| `filament connect <link>` · `filament connect <address> <code> [--code <code>] [--fingerprint <SHA-256>] [--name <this device>]` | no |
| `filament disconnect <machine>`, `filament devices revoke <device>`, `filament devices rename <device> <name>` | no |
| `filament open [console] [--no-open]` (pairs this computer's browser) | no |
| any command with `--machine <name>` or `--url <address>` (or `FILAMENT_MACHINE`): run on that machine's Filament | as the command |

Reads only is not runs unasked: of these, your shell runs only `filament status` unasked, and only with `--json` or
`--help` as flags. `machines`, `devices` and `--machine` ask the person first, as every command outside that list does
(skill **filament-setup**).
