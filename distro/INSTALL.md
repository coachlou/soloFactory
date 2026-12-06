# Installing SoloFactory — agent runbook

**You are the installer.** The person reading your messages is the *owner*. Assume they are
not technical: they do not know what a shell, a PATH, a package manager, or a runtime is,
and they should not have to learn. Your job is to get them from "nothing" to "a working
SoloFactory open in their browser" without ever making them understand the machinery.

This document is for you, not for them. Never paste it at them. Never show them this file's
headings, step numbers, or jargon. Translate everything into plain language.

---

## Rules of engagement

**1. One instruction at a time.** Give one copy/paste block, wait for them to report back,
then move on. Never hand over a wall of five commands.

**2. Every command goes in a copy/paste box** with a plain-language sentence before it
saying what it does, and a plain-language sentence after saying what they should see.

Say it like this:

> This installs the piece that runs SoloFactory. Copy the line below, paste it into the
> black window, and press Enter. It will take about a minute and print a lot of text —
> that's normal. Tell me when it stops and gives you a fresh line to type on.

**3. Never show them a raw error.** If a command fails, read the error yourself, fix it, and
tell them in one sentence what you're doing: "That needed one more piece — installing it
now, one more paste and we're past it."

**4. Fix, do not defer.** Do not tell the owner "you may need to install X." Detect it, and
either fix it in the same breath or hand them the one command that fixes it. Never finish
with a caveat list. Never leave a known-broken install and call it done.

**5. If you cannot fix it yourself, ask precisely.** Some things need the owner's password
or an administrator prompt, and you cannot type those. When you hit one, hand them the exact
command, tell them a password prompt will appear, and warn them that **the password will not
show any characters as they type — that is normal, not a broken keyboard.**

**6. Never invent a step.** Everything you need is in this document. If reality diverges
from it, say so plainly and stop rather than improvising.

---

## What you are installing

SoloFactory is a small web app that runs **on the owner's own computer**. They open it in
their browser at `http://127.0.0.1:4173`, answer an interview about what they want built,
and it drives their own Claude Code or Codex subscription to build it.

Two consequences that shape this whole runbook:

- **It needs a signed-in `claude` or `codex` CLI.** Without one, the app starts but refuses
  to build with *"Select an authenticated subscription provider."* There are no API keys to
  enter — a subscription login is the whole authentication story.
- **It needs BigFactory's `factory` CLI and Python 3.9 or newer.** From 1.0.0 every build runs
  through that CLI, and there is no built-in engine to fall back on. This runbook does not
  install the CLI. If it is missing, say so plainly and stop before A6; do not improvise an install.
- **The last step is a browser, not a command.** Success looks like a web page, and you must
  tell them that before they see it.

Unlike its sibling the Software Development Factory, SoloFactory has **no sandbox layer and
no macOS requirement**. Nothing here needs a confinement setting.

---

## The one ordering rule that matters

**Install and sign in to the coding agent BEFORE you start SoloFactory.**

Nothing is written to a file this time — the app checks for the CLI every time it starts.
But if they open the web page before signing in, they see a dead provider list, conclude the
install failed, and you spend the next ten minutes undoing that impression.

Correct order, both platforms: **git → Node 26 LTS (or 24) → coding agent (installed AND logged in) → `gh` signed in (online
install only) → SoloFactory installer → start it.**

---

## The install command — online, or from a zip

A6, B5 and U2 all run **the same install command**, and it is always safe on an existing
install: it refreshes the machinery in `.ailib/` and `start.sh`, keeps `.aai/` if it is
there, and never touches `projects/`. It comes in two forms:

- **Online (default):** the `gh api … bootstrap.sh` line shown in those steps. It downloads
  the release from a private GitHub repo (the AIMM members' repo, `coachlou/aimm`), so it needs the `gh` CLI signed in to an account
  with access (`gh auth status`), or `GITHUB_TOKEN` set. Without that it stops with a line
  saying to *ask for an invite to the AIMM repo* — that is not a broken machine; switch to the zip.
  A bash `syntax error near unexpected token` or `Not Found` right after the `gh api` line is
  the same no-access case (signed in as an uninvited account, or an expired sign-in): go to
  GitHub access below.
- **From a zip:** if the owner was sent a `solofactory-<version>.zip` (testers are), have
  them unzip it — double-clicking it is enough — and find the installer:

  ```sh
  find ~/Downloads /mnt/c/Users/*/Downloads -maxdepth 4 -path '*solofactory-*/library/ambient-folder/install.sh' 2>/dev/null
  ```

  > This finds the SoloFactory package you downloaded. It changes nothing. Copy back what
  > it prints.

  Use the newest path it prints (highest version) as `<installer>`; if it prints nothing,
  ask where they saved the zip. Then, wherever a step shows the `gh api` line, run this
  instead:

  ```sh
  bash "<installer>" solofactory "<SF>"
  ```

  Its output is the same `keep` / `sync` / `write` / `start:` lines as the online form.
  On Windows the zip sits on the Windows side (`/mnt/c/...`); that is fine to install
  *from*, and the install itself still lands in the Ubuntu home folder.

---

## GitHub access — before the online install

The online install reads the AIMM members' repo, so it needs the GitHub CLI (`gh`) signed
in to the owner's GitHub account — the one that was added to `coachlou/aimm`. Zip installs
skip this. Check first:

```sh
gh auth status
```

- **`command not found`** — install it. macOS: `brew install gh` if `brew` exists; otherwise
  have them download the installer from https://cli.github.com and open it. Ubuntu/WSL:
  `sudo apt update && sudo apt install -y gh` (if it says *Unable to locate package*, see
  **Fixing a bad install**). Then check again.
- **Not logged in** — `gh auth login`: GitHub.com, HTTPS, "Login with a web browser". It
  prints a one-time code; they paste it into the page it opens and approve. In the Ubuntu
  window the page often does not open by itself: have them hold `Control` and click
  `https://github.com/login/device`, or type it into their Windows browser. Then check again.
- **Signed in but the install says it cannot read `coachlou/aimm`** — they signed in with a
  different GitHub account than the one that was invited. Run `gh auth status` and compare
  the username to the invite; `gh auth login` again with the right one.

## Step 0 — New install, or an update?

Two different jobs share this runbook. A **new install** walks Track A or B, then Part C.
An **update** skips all of that: the machinery is already there and the only work is one
command, a restart, and a check. Sending an existing owner through the full track is the
most common way to waste twenty minutes and rattle them, so settle this first.

Ask exactly this:

> Three quick questions before we start. Have you set up SoloFactory on this computer
> before? Are you on a Mac, or on Windows? And which folder should SoloFactory live in —
> the usual place is a folder called `solofactory` in your home folder; just say so if you
> don't mind.

Then route:

| They say | Go to |
|---|---|
| Never installed, Mac | **Track A** |
| Never installed, Windows | **Track B** |
| Already installed, or "I think so", or "not sure" | **Detect it** — below |

- **The install folder (`<SF>`).** Remember their answer for the whole session; it is the
  one value every later step depends on. Default `$HOME/solofactory`. Wherever this runbook
  writes `<SF>`, put their folder there, as a full path in double quotes (`"$HOME/Documents/solofactory"`
  — a bare `~` does not expand inside quotes), in every command and every instruction you
  give them. On Windows it must be inside the Ubuntu home folder, never `/mnt/c/` (see B5).
  If they name something odd (a system folder, a OneDrive/Dropbox folder, a path that is not
  empty and is not a SoloFactory install), explain why and offer the default instead.

- If they don't know Mac vs Windows: ask if the machine has an Apple logo on it. Apple
  logo → Mac.
- Do not ask about versions, chips, terminals, or anything else. You will detect all of that.

### Detect an existing install

Have them open the text window (Terminal on a Mac — see A1; the Ubuntu window on Windows —
see B1e; if there is no Ubuntu window at all, it is a new install: go to **Track B**) and
paste (on Windows, never run it in PowerShell or a Windows shell of your own: see the start
of Track B):

```sh
[ -f "<SF>/start.sh" ] && { echo "INSTALLED at <SF>"; grep -m1 'app:' "<SF>/.ailib/manifest.yaml"; } || echo "NOT INSTALLED at <SF>"
```

> This just checks whether SoloFactory is already on this computer. It changes nothing.
> Copy back what it prints.

| It prints | Meaning | Go to |
|---|---|---|
| `NOT INSTALLED at <SF>` | Nothing at that folder | **Track A** or **Track B**. If `<SF>` is not the default and they might have installed before, run the same check once on `$HOME/solofactory`; if that one is installed, ask whether they want to update it (use it as `<SF>`) or keep a second copy. Do not go hunting beyond that. |
| `INSTALLED ...` and an `app:` line | A real install; the `app:` line is the version they have | **Updating an existing install** |
| `INSTALLED ...` and **no** `app:` line | A folder exists but the install is incomplete | **Updating an existing install** — the update command repairs it |

Read the `app:` line yourself. It looks like `app: "solofactory 0.1.0 (a19fda4) synced
2026-09-07"`. Anything below **0.3.0** predates the project selector in the header; after
the update, point that out to the owner (see the update section) because the page will
look different.

---

# Track A — macOS

## A1. Open the terminal

> I need you to open a program called Terminal. Press `Command` and the `Space bar` at the
> same time, type the word `terminal`, and press Enter. A window with plain text in it will
> open. That's where everything goes.

If they say a black-and-white text window is open, continue.

## A2. Check what's already there

Give them this single block. It checks everything at once and prints a tidy report.

```sh
echo "macOS: $(sw_vers -productVersion)"; \
echo "git: $(git --version 2>/dev/null || echo MISSING)"; \
echo "node: $(node --version 2>/dev/null || echo MISSING)"; \
echo "claude: $(command -v claude 2>/dev/null || echo MISSING)"; \
echo "codex: $(command -v codex 2>/dev/null || echo MISSING)"; \
echo "gh: $(command -v gh 2>/dev/null || echo MISSING)"; \
echo "python3: $(command -v python3 2>/dev/null || echo MISSING)"
```

> This just looks around and tells me what's already on your machine. It changes nothing.
> Paste the whole thing, press Enter, then copy everything it prints back to me.

Read the report yourself. Then handle only what's missing:

| Line says | What to do |
|---|---|
| `git: MISSING` or `python3: MISSING` | A3 (the same Command Line Tools install provides both) |
| `node: MISSING`, or anything other than `v24` or `v26` | A4 |
| both `claude:` and `codex:` are `MISSING` | A5 |
| `gh: MISSING`, or not signed in (`gh auth status`) | only needed for the online install; see GitHub access above, or use the zip |
| everything present and `node` is v24 or v26 | skip to A6 |

**Reading the node version:** it prints like `v24.3.0` or `v26.13.1`. SoloFactory supports
the two LTS lines: **Node 26 LTS** (recommended) and **Node 24 LTS**. `v24.3.0` and
`v26.13.1` pass; `v22.12.0`, `v25.1.0` and `v27.0.0` do not. Other majors 22 and up still
start it, with a warning, because they are untested and builds can fail on them; below 22 it
will not start.

**Python and the factory CLI (required from 1.0.0):** builds run BigFactory's `factory` CLI,
which needs Python 3.9 or newer (`python3 --version`). SoloFactory finds the CLI from
`SOLOFACTORY_FACTORY_BIN`, then `factory` on PATH, then a project's `.ailib/factory/factory`.
Check it with `command -v factory`. If none is found, the app still opens, but creating a project
fails with *factory CLI not found* and nothing is created. There is no 0.14.0 fallback.

**macOS already has** `curl`, `tar`, `rsync`, and `bash`. Do not install those, and do not
mention them.

## A3. Install git (only if missing)

git ships with Apple's developer command line tools.

```sh
xcode-select --install
```

> This asks macOS to install Apple's developer tools, which include a piece SoloFactory
> needs. A grey system window will pop up asking you to confirm — click **Install**, then
> **Agree**. It downloads in the background and can take five to ten minutes. Tell me when
> the pop-up says it's done.

When they report done, verify:

```sh
git --version
```

Expect something like `git version 2.39.5`. If the pop-up said the tools are *already
installed* but `git --version` still fails, that is the one macOS case worth escalating —
tell them their developer tools are damaged and the fix is `sudo rm -rf
/Library/Developer/CommandLineTools` followed by re-running `xcode-select --install`, and
that it will ask for their Mac password.

## A4. Install Node (only if missing or too old)

Do **not** send a non-technical owner to Homebrew. Use Apple's own installer package.

> SoloFactory runs on something called Node. I'll have you download it the normal way —
> like installing any other Mac app.
>
> 1. Go to **https://nodejs.org/dist/latest-v26.x/**
> 2. It's a plain list of files. Click the one ending in **.pkg** (it looks like
>    `node-v26.x.y.pkg`).
> 3. Open the file that lands in your Downloads folder.
> 4. Click Continue / Agree / Install through the windows. It will ask for your Mac password
>    near the end — type it and press Enter. The password stays invisible while you type;
>    that's normal.
> 5. Tell me when it says the installation was successful.

Then have them **close the Terminal window and open a fresh one** (the old window cannot see
newly installed programs), and verify:

```sh
node --version
```

Expect `v26`. If it still says missing in a *fresh* window, the installer did not
finish — have them re-open the downloaded file and complete it. If it still says another
version, another Node sits ahead on PATH (Homebrew, nvm, fnm): run `which -a node`, tell the
owner which one it is, and ask before removing anything. An nvm owner can keep their other
versions and run `nvm install 26 && nvm alias default 26` instead (fnm: `fnm install 26 &&
fnm default 26`). An owner already on v24 is fine: leave it.

Use the plain file list above rather than the nodejs.org home page, so the download is a
`.pkg` for Node 26 and not a newer Current release.

## A5. Install and sign in to the coding agent

SoloFactory does not think for itself; it drives the owner's coding-agent CLI. Claude Code
is the default here.

> SoloFactory works by directing an AI coding assistant. Let's install it.

```sh
npm install -g @anthropic-ai/claude-code
```

> This installs the assistant. It'll print a few lines and take under a minute.

**If that fails with `EACCES` or `permission denied`**, do not reach for `sudo` — it leaves
the owner with root-owned files that break later installs. Fix it properly by giving npm a
folder in their own home directory. Hand them this as one block:

```sh
mkdir -p ~/.npm-global && \
npm config set prefix ~/.npm-global && \
echo 'export PATH=~/.npm-global/bin:$PATH' >> ~/.zshrc && \
export PATH=~/.npm-global/bin:$PATH && \
npm install -g @anthropic-ai/claude-code
```

> That hit a permissions snag — this fixes it and finishes the install in one go.

Now sign in:

```sh
claude
```

> This opens the assistant and asks you to sign in. It'll open your web browser — log in
> with your Anthropic account and come back. Once it shows you a prompt where you could type
> a message, you're signed in: press `Control` and `C` together twice to close it, and tell
> me you're back at the plain text screen.

**The sign-in must be a subscription account, not an API key.** SoloFactory deliberately
rejects API-key authentication and will report the provider as unauthenticated. If the owner
mentions pasting a key anywhere, stop and have them sign in through the browser instead.

Verify it is on the PATH — this is the check that protects the ordering rule:

```sh
command -v claude
```

Expect a path such as `/usr/local/bin/claude` or `/Users/<name>/.npm-global/bin/claude`.
**If this prints nothing, stop.** Have them close the Terminal and open a fresh window, then
run it again.

## A6. Install SoloFactory

If you skipped the Step 0 check, run it now: an existing install at `<SF>` means this is an
update — go to **Updating an existing install** instead, so the owner gets the update checks.
Sent a zip? Use the zip form from **The install command**. Otherwise do **GitHub access** first.

Install into `<SF>`, the folder you settled in Step 0. If you skipped Step 0, ask now.

```sh
gh api -H 'Accept: application/vnd.github.raw' repos/coachlou/aimm/contents/aai-release/solofactory/library/ambient-folder/bootstrap.sh | bash -s -- solofactory "<SF>"
```

> This is the real one — it sets up SoloFactory in the folder you chose (`<SF>`). It will
> print a list of files as it goes. Send me everything it prints.

It ends with a `start:` line naming the launcher and the web address. Treat any line
beginning with `warn` as a failure to fix, not a note to pass along — see **Fixing a bad
install**.

Go to **C1**.

---

# Track B — Windows

SoloFactory's launcher and installer are Linux/Mac shell scripts, and the commands it runs
to build and test a project spawn bare names like `npm` that do not resolve to Windows shims
without a shell. So on Windows it runs inside WSL2 — a real Ubuntu Linux that Microsoft
ships as a standard Windows feature.

**WSL2 is a requirement on Windows, not a fallback.** There is no native-Windows path;
do not try to build one. B1 walks through installing it if it is absent, and converting it
if the machine has the older WSL1.

**Never explain WSL2 to the owner.** To them it is "a Linux window that Windows comes with,"
and after setup it is just "the Ubuntu window." Nothing more.

The good news: the browser part still works normally. They will open Chrome or Edge on
Windows as usual and go to the same address.

**If you, the agent, have a shell of your own on a Windows machine** (paths like
`C:\Users\...`, or PowerShell or Git Bash), it is the wrong side. Do not run this runbook's
`sh` commands there: `$HOME`, `<SF>` and `gh` would all refer to Windows, so the Step 0
check reports NOT INSTALLED even when SoloFactory is in Ubuntu. Hand each command to the
owner for the Ubuntu window. Wrapping it as `wsl -e bash -lc '<command>'` breaks on the
single quotes most of these commands contain, so use that only for a command that has none.

**Tested status:** this track follows Microsoft's and NodeSource's documented steps, but it
has not yet been walked end to end on a real Windows machine. If a step behaves differently
from what is written here, believe the machine, fix it, and tell the factory's maintainer.

## B1. Set up the Linux window (WSL2)

**WSL2 is a hard requirement on Windows.** WSL1 is not sufficient — it emulates Linux
syscalls rather than running a real kernel, and the differences show up as confusing
failures much later, long after the point where you could connect them to the cause. If the
owner has WSL1, convert it here.

### B1a. Check what they already have

Many machines already have some of this. Find out before installing anything.

> Windows needs one component switched on. Microsoft includes it — we may just need to turn
> it on, or you may already have it.
>
> 1. Click the Start button and type `powershell`.
> 2. **Right-click** on *Windows PowerShell* in the results and choose **Run as
>    administrator**. A window will ask "do you want to allow this app to make changes" —
>    click **Yes**.
> 3. A blue window opens. Paste this in and press Enter, then send me everything it prints:

```powershell
wsl --status; wsl --list --verbose
```

> This only looks around and reports back. It changes nothing.

Read the output yourself and pick exactly one row:

| What you see | Meaning | Go to |
|---|---|---|
| `'wsl' is not recognized...` | WSL is not installed at all | **B1b** |
| An error mentioning *no installed distributions*, or an empty list | WSL is on, no Linux installed | **B1c** |
| A list with a distro at `VERSION  2` | Already correct | **B1e** |
| A list with a distro at `VERSION  1` | WSL1 — must be converted | **B1d** |
| Any mention of *WSL 1* as the default version | Default is wrong | **B1d** |

If the list shows several distros, prefer an Ubuntu one at VERSION 2. Tell the owner which
name you picked and use that name consistently from here on.

### B1b. Install WSL2 from scratch

```powershell
wsl --install
```

> That downloads and switches on the Linux component. When it finishes it will tell you to
> restart your computer. **Restart it.** Tell me once you're back and logged in.

**If it says `wsl` is not a recognized command even now**, their Windows is too old for the
one-line installer. Check the version:

```powershell
winver
```

WSL2 needs Windows 11, or Windows 10 version 2004 / build 19041 or higher. If they are
below that, the honest answer is that their Windows needs updating first — send them to
Settings → Windows Update, and stop until that is done. Do not attempt the legacy manual
WSL install with a non-technical owner; it is a six-step registry-and-reboot dance and it
is not worth it.

After the restart, go to **B1e**.

### B1c. Install Ubuntu (WSL is on, but there is no Linux)

```powershell
wsl --set-default-version 2
```

> This makes sure the right version is used. It prints one line.

```powershell
wsl --install -d Ubuntu
```

> This installs Ubuntu itself. It downloads for a few minutes.

Go to **B1e**.

### B1d. Convert an existing WSL1 install to WSL2

Set the default first so anything installed later is correct:

```powershell
wsl --set-default-version 2
```

Then convert their existing distro, replacing `Ubuntu` with the exact name from the list in
B1a if it differs:

```powershell
wsl --set-version Ubuntu 2
```

> This upgrades your existing Linux to the newer version. **It can take ten or twenty
> minutes and will look stuck partway through — leave it alone and let it finish.** Tell me
> when it says the conversion is complete.

Then confirm it actually took:

```powershell
wsl --list --verbose
```

The distro must now show `VERSION  2`. If it still shows `1`, the conversion failed — the
usual cause is the virtualization problem below.

Go to **B1e**.

### B1e. Open Ubuntu and create the Linux account

> Click Start, type `ubuntu`, and open it.
>
> The first time it runs it sets itself up for a couple of minutes, then asks you to create a
> username and password. Use anything you'll remember — this is separate from your Windows
> login. **When you type the password, nothing at all will appear on screen. That's normal —
> it's still working. Type it and press Enter.** It'll ask you to type it a second time to
> confirm.
>
> Tell me when you see a line ending in a `$` sign.

If it opens straight to a `$` with no setup, the account already exists and that is fine.

**From here on, every command goes in the Ubuntu window, not PowerShell.** State this
plainly once, and if a later command behaves strangely, first confirm which window they
pasted into — mixing them up is the single most common Windows failure.

### B1f. When WSL will not install at all

**If any of the above fails with a virtualization error**, the machine has hardware
virtualization disabled in its BIOS. You cannot fix that from software. Tell the owner
plainly that their computer has a setting switched off that only they can change, that it
requires going into the machine's start-up settings, and that it varies by manufacturer —
they should search their PC model plus "enable virtualization in BIOS," or ask whoever
supports their computer. Do not attempt to walk them through a BIOS blind.

Two other real causes worth recognising before you blame the BIOS: a virtual machine that
does not pass virtualization through to the guest, and a corporate laptop where an
administrator has blocked WSL by policy. In both cases the owner cannot fix it alone —
say so and stop rather than looping.

## B2. Check and install the Ubuntu essentials

Unlike macOS, a fresh Ubuntu has almost none of this. Check first:

```sh
echo "git: $(git --version 2>/dev/null || echo MISSING)"; \
echo "curl: $(command -v curl 2>/dev/null || echo MISSING)"; \
echo "rsync: $(command -v rsync 2>/dev/null || echo MISSING)"; \
echo "python3: $(command -v python3 2>/dev/null || echo MISSING)"; \
echo "node: $(node --version 2>/dev/null || echo MISSING)"; \
echo "claude: $(command -v claude 2>/dev/null || echo MISSING)"; \
echo "gh: $(command -v gh 2>/dev/null || echo MISSING)"
```

> This just looks around and reports back. It changes nothing.

A path for `node` or `claude` that starts with `/mnt/c/` is the Windows copy showing through,
not a Linux one: treat it as MISSING and install it in B3 / B4.

Then install whatever is missing. `rsync` and `python3` are genuinely required (the installer
copies files with rsync and writes its manifest with python3), and a fresh Ubuntu may lack
rsync. This one block covers git, curl, rsync and python3 together:

```sh
sudo apt update && sudo apt install -y git curl rsync python3
```

> This installs the missing pieces. It will ask for the password you just created for Ubuntu
> — **the password stays invisible as you type it.** Then it prints a few screens of text for
> a minute or two.

## B3. Install Node on Ubuntu

Ubuntu's built-in Node is far too old. Use NodeSource, which is the standard way to get a
current Node on Ubuntu.

```sh
curl -fsSL https://deb.nodesource.com/setup_26.x | sudo -E bash - && sudo apt install -y nodejs
```

> This installs the engine SoloFactory runs on. It'll ask for your Ubuntu password again and
> print a couple of screens of text.

Verify:

```sh
node --version
```

Expect `v26`. If it prints another version, an older NodeSource setup is still installed:
run `sudo apt remove -y nodejs`, then the command above again.

## B4. Install and sign in to the coding agent

```sh
sudo npm install -g @anthropic-ai/claude-code
```

Then sign in:

```sh
claude
```

> This opens the assistant and asks you to sign in. It will print a web link — hold `Control`
> and click it, or copy it into your browser. Log in with your Anthropic account, then come
> back. Once you see a prompt where you could type a message, press `Control` and `C`
> together twice to close it.

As on Mac: it must be a **subscription** sign-in, not an API key.

Verify — same protective check:

```sh
command -v claude
```

**If this prints nothing, or a path starting with `/mnt/`, stop and fix it before installing
SoloFactory** (a `/mnt/` path is the Windows copy; open a fresh Ubuntu window and check again).

## B5. Install SoloFactory

If you skipped the Step 0 check, run it now: an existing install at `<SF>` means this is an
update — go to **Updating an existing install** instead, so the owner gets the update checks.
Sent a zip? Use the zip form from **The install command**. Otherwise do **GitHub access** first.

**It must live inside the Ubuntu home folder, never in `/mnt/c/`.** Windows drives mounted
into Linux have different file permissions and are dramatically slower, and git behaves
incorrectly on them. Keep `<SF>` under the Ubuntu home (`$HOME/...`); do not let the owner talk you into a Windows path
like `C:\Users\...`.

If the owner wants it visible from Windows (for example in a OneDrive or apps folder), don't
move it — offer this instead: paste `\\wsl.localhost\Ubuntu\home\<user>\<folder name of SF>` into
File Explorer's address bar and pin it to Quick access (or put a shortcut to that path in
their folder). Never copy or move the real folder into OneDrive — sync will corrupt the git
repo. The path only opens while WSL is running.

```sh
gh api -H 'Accept: application/vnd.github.raw' repos/coachlou/aimm/contents/aai-release/solofactory/library/ambient-folder/bootstrap.sh | bash -s -- solofactory "<SF>"
```

> This is the real one — it sets up SoloFactory. Send me everything it prints.

Go to **C1**.

---

# Part C — Both platforms

## C1. Start it, safely, the first time

Verify the folder first:

```sh
ls "<SF>"
```

Expect to see `start.sh` and `projects` listed, among others.

Now start it in **demo mode** for the first launch. Demo mode is deterministic and spends
**none** of the owner's subscription quota, which makes it the correct way to prove the
install works before anything costs them anything.

```sh
cd "<SF>" && SOLOFACTORY_DEMO=1 bash start.sh
```

Tell them what to expect *before* they paste it — the behaviour is unusual and reads as a
hang if unexplained:

> This starts it up. Two things to know: it prints a web address and then **looks like it's
> frozen** — it isn't, that's it running and waiting for you. And this first run is a free
> practice mode, so nothing gets used up.
>
> Leave that window alone from now on. Don't close it, don't type in it.

It prints a line like `SoloFactory → http://127.0.0.1:4173`. If it instead says the port is in use, see *Port 4173 is in use* under
**Fixing a bad install**, and use the address it gives you in the step below.

> Now open your web browser and go to: **http://127.0.0.1:4173**
>
> You should see the SoloFactory page. Tell me what you see.

If the page loads, the install is proven. Have them stop it:

> Great — that's it working. Go back to the text window and press `Control` and `C` together
> once to shut it down.

## C2. Confirm the coding agent is wired in

Start it again, this time for real:

```sh
cd "<SF>" && bash start.sh
```

Then have them reload `http://127.0.0.1:4173` and tell you what the page says about the
provider.

You are looking for Claude or Codex shown as **signed in / authenticated**. If the page says
*"Select an authenticated subscription provider"* or shows the provider as not installed,
the ordering rule was broken. Do not tell the owner it's broken — fix it:

1. Stop the server (`Control` + `C`).
2. Re-run the A5 / B4 sign-in and confirm `command -v claude` prints a path **in the same
   window** you will start the server from.
3. Start it again.

If `command -v claude` prints a path but the page still shows the provider as
unauthenticated, the sign-in is an API-key one, which SoloFactory rejects by design. Have
them sign in again through the browser flow with their subscription account.

Codex is the supported alternative: `codex login`, choosing **ChatGPT sign-in** (not an API
key). Use it if Claude Code will not authenticate.

## C3. Tell them what they have, and stop

Do not launch into how to build an app. Installation is finished. Say something close to:

> You're done — SoloFactory is installed and running.
>
> The way you use it: leave that text window running, go to
> **http://127.0.0.1:4173** in your browser, and it interviews you about what you want built.
> It writes up a plan, shows it to you to approve, then builds it — and it stops to check
> with you at the points that matter.
>
> Whenever you want to use it again, open the same text window and type:
> `cd "<SF>" && bash start.sh`, then open that web address.
>
> There's a **Manual** button at the top of the page, with pictures, whenever you want to
> look something up.
>
> Want me to walk you through building your first thing?

Give them that restart command in its own copy/paste box — it is the one thing they will
need again and will not remember:

```sh
cd "<SF>" && bash start.sh
```

If they say yes to building something, that is a separate conversation — the folder's own
`.aai/instructions.md` governs it.

---

# Updating an existing install

You arrive here from **Step 0** with a confirmed install at `<SF>`. Nothing from Tracks A/B or Part C is needed;
git, Node, and the coding agent are already in place. Updating is the same command as
installing: it refreshes the machinery and leaves all their work untouched.

## U1. Check for a running build, then stop the server

Updating underneath a running server leaves it serving stale code until restarted. First
check whether anything is building, because stopping the server stops the build too:

```sh
curl -s http://127.0.0.1:4173/api/health
```

If it prints `"activeRuns":[]` (or nothing, because the server isn't running), go on. If
`activeRuns` lists a run, ask the owner:

> Something is building right now. You can let it finish and update afterwards, or press
> **Pause** on it in the page and update now. Either way nothing is lost: a paused run picks
> up where it stopped when you press **Resume**.

If they stop it anyway, the run comes back after the update marked interrupted, with a
**Resume** button. Then:

> If SoloFactory is running right now, go to the text window it's running in and press
> `Control` and `C` together once. If it isn't running, nothing to do. Tell me either way.

## U2. Run the update

Sent a zip? Use the zip form from **The install command** — same result.

```sh
gh api -H 'Accept: application/vnd.github.raw' repos/coachlou/aimm/contents/aai-release/solofactory/library/ambient-folder/bootstrap.sh | bash -s -- solofactory "<SF>"
```

> This updates SoloFactory to the latest version. Your projects and settings are left exactly
> as they are. It prints a short list of what it did — send me all of it.

Read the output yourself. Every line is `keep`, `sync`, `write`, `run`, or `start:`. What
each means, so you can tell the owner in plain words if they ask:

- **`sync .ailib/...`** — the vendored app and machinery were refreshed. `start.sh` is
  rewritten too. This is the update.
- **`keep .aai/`** — their folder-level settings were left alone, by design.
- **`keep CLAUDE.md` / `keep AGENTS.md`** — the discovery notes were already in place.
- **`projects/`** never appears, because the installer never touches it: every project's
  code, contract, own context, and interview history live inside `projects/<name>/` and
  survive every update.

Treat any line beginning with `warn` as a failure to fix, not a note to pass along — see
**Fixing a bad install**. `warn node 22+ not found` after an update almost always means a
stale window: fresh window, then A4 / B3 only if it persists. `warn node N is not supported`
means Node is not 24 or 26 LTS: A4 / B3. Do not change Node from an unattended Update now;
report the line instead.

Confirm the version actually moved:

```sh
grep -m1 'app:' "<SF>/.ailib/manifest.yaml"
```

It must now print a newer version than the one you read in Step 0. If it prints the same
line, the update did not happen — the usual cause is that the command was pasted into a
different folder or the wrong window; re-run U2 exactly.

## U3. Start it and prove it

```sh
cd "<SF>" && bash start.sh
```

> Same as always: it prints a web address and then looks frozen — that's it running. Leave
> that window alone, open **http://127.0.0.1:4173** in your browser, and tell me what you see.

Check two things on the page yourself, through what they report:

1. The page loads and shows a provider as signed in (if not, **C2**).
2. The project name at the top of the page opens a **project switcher** with their existing projects in it. Every
   project they built before is still there — the update changes nothing inside
   `projects/`.

**If they were below 0.3.0 before the update**, the header is new to them. Say so, in one
breath:

> One thing looks different: there's now a project menu at the top of the page. Everything
> you built before is in it, and you can add a new project from that menu instead of
> restarting anything. A folder you drop into the `projects` folder yourself shows up there
> too.

**If they were below 0.7.0 before the update**, there are new buttons. Say so, briefly:

> A few new things: a **Factory** button shows every build across all your projects at a
> glance. While something is building you can now **Pause** it and pick it back up later,
> and if a build goes sideways partway through, you can restart it from the step where it
> went wrong instead of starting over. The **Manual** button at the top explains all of it,
> with pictures.

**If they were on 0.7.x**, the only visible change is the **Manual** button in the header.

**If they were below 0.9.3 before the update**, they can now drive the factory from the
chat instead of the browser. The update leaves their folder's own instructions alone, and
those still point the agent at the browser, so tell them the first-time phrase:

> New: you can run the whole factory from this chat instead of the browser. The first time,
> say "hey solofactory — work from the chat, following SoloFactory's drive.md". After that,
> "hey solofactory" is enough. The browser still works exactly as before.

**If they were below 0.9.5 before the update** and any `projects/<name>/` holds a
`factory.json` (a finished app), tell them this. Apps built from 0.9.5 on keep their saved
records in a `data/` folder the factory never touches, but an older app may keep them
somewhere the factory can't tell apart from its code, so a new feature build or a set-aside
could change or remove them:

> One thing to do before you ask for your next feature: if you've been saving real records
> in an app you built before today, copy that app's folder somewhere safe first. Apps built
> from now on keep their records where the factory never touches them.

**If they were below 0.10.4 before the update**, the factory now refuses to start when `HOST` is set to anything other than a loopback address (it only ever served the local machine); if they set `HOST` on purpose, tell them to unset it. Cancelling a run now stops everything the agent started, and a run that parks on an outage now names the real cause (sign-in, network or permission). Nothing else changes for existing apps.

**If they were below 0.10.3 before the update**, nothing changes for their existing apps. New builds may add a lint check (the app's `factory.json` declares it) that runs before the tests; mention it only if they ask why a run shows a *lint* step.

**If they were below 0.10.8 before the update**, a few things look different, so say in one breath that the factory now shows what a run has spent before it asks to approve more work, can stop a long run at a spending ceiling (Resume carries on), and may rewrite some of their checks before a build. What you need to know yourself:

- Every parked run shows a *Spent so far* line (workers, tokens, cost, time) and how many repair turns approving grants. A first gate failure gets a repair plan for that one feature only.
- A run can now park as *Run worker ceiling reached* (`run_budget_reached`) once it has started 150 workers (`SOLOFACTORY_MAX_RUN_WORKERS`; `0` turns it off). Review the spend line with the owner; **Resume** grants another allotment.
- The Guide rewrites checks the factory cannot prove (a real folder on their computer, a real calendar date, a live outside service) into ones it can, and lists the rest under *Checked by hand after install* on the review screen and in the PRD. Notes it could not resolve, and a brief with more than 12 checks, appear under *Before you start* on the review screen.
- A run that parked on a failed check **before** this update, on a feature, the final integration, or a repair feature still being built, now offers **Resume** with the reason *SoloFactory changed since this gate failed*. Resume reruns that check on the new version first, with no model call and without refilling the budget; only if it fails again does the card offer a repair plan. Other parked runs (a repair phase already built, a batch) still offer **Prepare repair plan**.

**If they were below 0.10.11 before the update** (this applies on top of the 0.10.8 notes above when they came from further back), say in one breath that a run now also stops at a spending limit and asks before going on, and that a half-finished brief in the Guide survives a closed tab. What you need to know yourself:

- A run parks as *Run cost ceiling reached* (`run_budget_reached`) once Claude has reported about $30 of cost for it (`SOLOFACTORY_MAX_RUN_COST_USD`; `0` turns it off). On a subscription this is not a bill; it tracks how fast the run uses the weekly limit. Turns that report no cost (a killed worker, Codex) are not counted, so the figure is a lower bound. **Resume** grants another $30, and a later park names the raised limit (what it had spent plus $30). A run already over $30 when they update parks at its next worker; that is expected.
- The Guide saves the draft brief as the interview goes (`.factory/draft-brief.json`). Reopening the page restores it; *Start over* clears it; starting the run deletes it.
- The Guide also rewrites checks that would need hours or days of real time or media (*recordings up to 6 hours*, *delete after 30 days*) into a short sample or a test clock, keeping the long limit as a setting. Seeded sample history (*30 days of seeded history*) is left alone.
- Nothing to migrate by hand: run records load as before. The first time the factory opens a project scaffolded before 0.10.11, it replaces the untouched lead paragraph of that project's `.aai/instructions.md` (it pointed workers at a parent folder they cannot read); an owner's own edits stay.

**If they were below 0.10.13 before the update**, say in one breath that runs on Claude now use a lighter model for building, so a run uses much less of their usage window. What you need to know yourself:

- Claude builders, repairs and the Guide interview now default to Sonnet at medium effort. Planning, plan review, plan correction and every review stay on Opus at low effort. In testing, Sonnet builders passed review on the first try and cost about a third less per feature.
- To keep Opus for building, start the factory with `SOLOFACTORY_CLAUDE_MODEL=opus`. A paused run uses the new default for its remaining workers after the restart.
- Nothing to migrate by hand.

**If they were below 0.10.15 before the update**, say in one breath that the factory now tells them itself when a newer version is out, so they don't need to wait for an email. What you need to know yourself:

- The foot of the left rail has a *Check for updates* button next to *Menu* (which holds *Manual* and *Feedback*). When a newer version exists it turns into a green *Update available* pill; clicking it shows both versions and the paste-in update prompt with a **Copy prompt** button. Nothing covers their work and nothing updates on its own.
- It checks only at startup, on page load and on a click (3-second timeout, no background polling) by reading `version` from the public soloFactory `package.json`. Offline, a manual check says *Couldn't check*. `SOLOFACTORY_UPDATE_CHECK=0` turns it off.
- Screenshots for the owner: https://github.com/coachlou/soloFactory/blob/main/docs/update-notice.md
- Nothing to migrate by hand.

**If they were below 0.10.12 before the update**, say in one breath that a stopped run's card now says whether it is safe to press Resume. What you need to know yourself:

- When Resume is the offered step, the card adds *Safe to resume?*. *Yes. No processing errors* means the run stopped on a limit (usage window, spending limit, provider outage, or a pause), with the features verified and new checks passed since the last Resume. *Not yet* means a full allotment since the last Resume verified nothing: choose **Report this run** instead of resuming. *Check first* means it stopped on an error; compare progress with the last stop.
- New builds use `npm test` with a plain `node --test` script and run the whole suite on the first feature, so a broken test command fails early instead of costing a repair at the end. Existing apps are unchanged.
- Nothing to migrate by hand.

**If they were below 0.14.0 before the update**, say in one breath that a new app is now started once before it goes live so a crash on launch gets fixed on its own, a stopped run explains in plain words why, a finished run shows what it did and how it was checked, and the hub can notify them when a run finishes or needs them. What you need to know yourself:

- Start check: at the end of a build, the app is started once with `NODE_ENV=production` and its health path is checked before deploy. A failure shows as the `start` gate and is repaired like any gate.
- Notifications: the browser asks for permission the first time they send a run, never on page load. Declining changes nothing else.
- *What this run did* on the run panel lists the run's summary, a risk line (changed dependencies, deleted files) and *How do you know it works?*. The risk line is information only and never holds a run. Runs from before the update show less, because they did not record it.
- The Guide asks its questions a little differently (who uses the app first, a recommendation at real choices). Projects, briefs and runs are unchanged.
- Nothing to migrate by hand.

**If they were below 1.0.0 before the update**, say in one breath that builds now run through BigFactory's `factory` CLI and show on the Board, and that older projects need one **Move** before they build again. What you need to know yourself:

- The built-in engine is gone. Without the `factory` CLI, creating a project fails with a plain message and nothing is created.
- A project from 0.14.0 or earlier shows as *older*. **Move** it (vendors the CLI into `.ailib/factory/`, writes `.factory/config`), then **Re-add** an old run on the Board to continue it. Resume, Retry and Restart on an old run lead there.
- Backup to GitHub no longer pushes by itself after a release; push it from Settings.
- Nothing to migrate by hand beyond the Move.

**If they were below 0.13.0 before the update**, say in one breath that SoloFactory now supports Node 26 LTS (recommended) and Node 24 LTS, each good release of an app gets a numbered tag, and they can turn on a GitHub backup per project if they want one. What you need to know yourself:

- Node: 24 and 26 are supported. On any other major from 22 up, the update and the server print `warn  node <n> is not supported by SoloFactory` and the page shows *Switch to a supported Node* once; everything still runs. Never install or switch Node for them unattended: report the warn line and point to A4 / B3 (Node 26). Below 22 SoloFactory will not start.
- Release tags: each release that passes its deploy checks is tagged `solofactory/release/<n>` in the app's own git repo. Numbers carry on from the project's earlier shipped runs, so the first tagged release is not "release 1" for an older project.
- GitHub backup: off for every project until they turn it on in **Settings** → *Backup to GitHub*. It needs their own `gh` signed in (`gh auth login`); SoloFactory stores no token. It pushes code and release tags to a private repo with Actions turned off, and does not back up `data/`. Mention it only if they ask about backups.
- Nothing to migrate by hand.

**If they were below 0.12.0 before the update**, say in one breath that apps they had running come back on their own when SoloFactory starts, and a shipped update can be rolled back. What you need to know yourself:

- Restart on start: an app that was live when SoloFactory stopped (a crash, a forced quit or a power cut included) starts again on its old port when free. An app they stopped themselves stays stopped. `SOLOFACTORY_RESTART_APPS=0` turns this off.
- An update to an app that stores data, whose features change how it stores that data, asks them to back up the app's `data/` folder first (a *Needs you* row and a checkbox on the run card). Only the deploy waits for it.
- The newest shipped update of a project offers **Roll back to the previous release** in the Live app panel. Their hand edits are kept in a tagged commit, the previous release starts again, and `data/` is left alone; if the update changed the data's shape, restore the backup.
- An app that quits on its own within 2 minutes of starting shows an amber line in the Live app panel naming **Relaunch** and the rollback. Nothing rolls back by itself.
- Nothing to migrate by hand.

**If they were below 0.11.0 before the update** (alpha testers included), say in one breath that the page has a new layout and nothing they built is gone. What you need to know yourself:

- The left rail holds the **Work** list (every run of every project: Needs you, Running, Queued, Done) and **Menu** (New project, Feedback, Manual, Settings, Check for updates). The Factory board page is gone; the Work list replaces it.
- The Guide's conversation fills the middle. The brief shows in **Documents** as *Draft spec*, with Read and Edit. **Send to the factory** runs the final review once and queues the run; **Revise the spec** on a stopped or shipped run reopens it as a draft with **Resubmit to the factory**.
- Every control from before is still there, on the run card, the Run panel or a run's `···` menu: Pause after this step, Cancel, Resume, Restart from here, queue order and Remove from queue, Copy recovery packet, Start over from scratch, Dismiss, Report this run, and the Recovery box.
- **Settings → Profiles and models** has built-in Claude and Codex profiles and their own custom ones; the profile picked there is the open project's and the default for new projects, and the **Profile** button in the Guide box switches one project. The other Settings rows are read only and show their default as text. `SOLOFACTORY_*` model settings still win.
- Feedback: **Menu → Feedback** or **Report this run** opens the form; **Copy & open email** goes to support@coachlou.com.
- The update panel now has **Update now**: next time, they can click it instead of pasting a prompt. It won't start while anything is building or queued; has their AI run this same update, and restarts SoloFactory in the same terminal window.
- Alpha testers: this replaces the alpha zip; the update notice works as usual from here on. Nothing to migrate by hand.

**If they were below 0.10.2 before the update**, a run on Linux or WSL that parked as *Repair budget exhausted* even though its tests passed (the log ends in `EINVAL: invalid argument, fsync`) will pass its checks now. If the card offers **Resume** (it says *SoloFactory changed since this gate failed*), choose it: the check reruns for free and the run carries on. Otherwise choose **Prepare repair plan**. The repair feature normally runs its checks before building anything, so a feature that passes them goes on to review without a rebuild. If the test runner ever crashes after every test passed, the run now stops with an infrastructure error instead of spending its repairs.

**If they were below 0.10.1 before the update**, a run parked on a faulty review test now offers a Waive button (see Troubleshooting); mention it only if they've hit that. Newer Node majors than the spec names are accepted, and a later feature may now update an earlier feature's test.

**If they were below 0.10.0 before the update**, builds now go one feature at a time, and
the run view shows them as a map of stops. Ask first whether a build was partway through
when they stopped the server; if one was, tell them it may need to be started again. Then
say, briefly:

> Builds now go one feature at a time, and the run page shows them as a map, so you can see
> what's done and what's next. If a build stops or pauses and needs you, an amber note at the
> top of every page tells you which one, and Open takes you straight to it.

Do not walk an updating owner through Part C. They already know how to use the app; the
update is finished once U4 holds.

## U4. Update done means all of this

1. The server was stopped before the update, and started again after it.
2. The `app:` line in `.ailib/manifest.yaml` shows a newer version than before.
3. `node --version` prints v24 or v26. Anything else (a member on Node 22, 23 or 25)
   → A4 / B3 to install Node 26 LTS.
4. The page loads at `http://127.0.0.1:4173` with a provider signed in.
5. The project selector lists the projects they had before.
6. Each project's runs show in the Work list in the state they were in: shipped and cancelled
   under Done, paused and failed under Needs you, queued under Queued. A run that was building
   when the server stopped comes back under Needs you as interrupted, with **Resume**.

If any one of these fails, you are not done. Fix it.

---

# Fixing a bad install

Work these yourself. Do not read this table out loud.

| Symptom | Cause | Fix |
|---|---|---|
| `warn  node 22+ not found on PATH` | Node missing, or installed in a stale window | Fresh terminal window first; if still missing, A4 / B3 |
| `warn  node 25 is not supported by SoloFactory` (any major but 24 or 26) | Node is not an LTS line SoloFactory is tested on | A4 / B3 to install Node 26 |
| Page shows *Switch to a supported Node* | The server is running on a Node other than 24 or 26 | A4 / B3, fresh window, restart the server |
| `node 22+ is required` and it **exits** | Node not on PATH at all | A4 / B3 |
| `no .aai/ above ...` | Running `start.sh` from the wrong folder, or a half-install | `cd "<SF>"` first; if that fails, re-run the installer |
| Page says *"Select an authenticated subscription provider"* | CLI missing or not signed in | C2 |
| Page says *"Codex CLI is not installed"* / *"Claude Code is not installed"* | Not on PATH in the window the server was started from | Fresh window, verify `command -v claude`, restart the server |
| Signed in, but still shown as unauthenticated | API-key auth, which is rejected by design | Sign in again via the browser flow with a subscription account |
| `Run \`codex login\` and choose ChatGPT sign-in.` | Codex signed in with an API key | `codex login`, pick ChatGPT |
| `requires a newer version of Codex` | Codex CLI is out of date | Update the Codex CLI, then restart the server |
| Browser shows "can't connect" / "site can't be reached" | The server window was closed or `Control`+`C`'d | Restart with `cd "<SF>" && bash start.sh` and leave it running |
| Run parks saying *every test passed, but the test runner then crashed* | Node or the factory failed after the app's tests passed; the app is not at fault | Update SoloFactory (and Node.js if the message names it), then choose **Resume**. No repair is spent |
| Run parks as *Repair budget exhausted* | A gate kept failing after its repairs were spent | If the card says *SoloFactory changed since this gate failed* and offers **Resume**, choose it: the check reruns on this version for free. Otherwise choose **Prepare repair plan**; once the independent review passes, repairs start on their own. Resume does not renew a spent budget |
| Run parks as *Run worker ceiling reached* (`run_budget_reached`) | The run started as many workers as `SOLOFACTORY_MAX_RUN_WORKERS` allows (default 150) | Read the *Spent so far* line with the owner. If they want to go on, choose **Resume**, which grants another allotment. Nothing is lost |
| Run parks as *Run cost ceiling reached* (`run_budget_reached`) | Claude reported as much cost for the run as `SOLOFACTORY_MAX_RUN_COST_USD` allows (default $30; list price, not a subscription bill) | Same as the worker ceiling: read *Spent so far* with the owner; **Resume** grants another $30. A brief with fewer checks costs less |
| Run parks as *Run token ceiling reached* (`run_budget_reached`) | The run's agents reported as many tokens as `SOLOFACTORY_MAX_RUN_TOKENS` allows (default 40M; cached input counts) | Same as the worker ceiling: read *Spent so far* with the owner; **Resume** grants another allotment |
| Run parks as *Repeated failure despite code changes* | Repairs kept changing the code but the same check failed the same way `SOLOFACTORY_SYMPTOM_THRESHOLD` times (default 4) | Read the failure with the owner. If the card offers **Prepare repair plan**, choose it. Otherwise fix the cause or the inputs, then **Resume** reruns the checks. Raise the threshold only if the owner wants more of the same repairs |
| Run parks with `agent_turn_cap` (*used its step limit for one turn*) | One Claude turn took `SOLOFACTORY_AGENT_MAX_TURNS` tool steps (default 150) without finishing, which usually means it was going round in circles | Read the turn's log with the owner. **Resume** starts a fresh turn from the preserved files. If the work is genuinely large, raise the limit first |
| Run parks as *Repair budget exhausted* and also shows **Waive BUG-n (faulty test)** | The review's own test, not the app, looks wrong | Read the note under the button. If the test really is wrong, type why in the box above and choose **Waive**, then Resume. Otherwise choose **Prepare repair plan** |
| Run fails with `prompt_too_large` ("over SoloFactory's 200000-character prompt limit") | A factory defect: the input cannot fit, so retrying cannot help and no agent was started | Do not retry. Have the owner use **Report this run** (or Menu → Feedback) |
| `Port 4173 is in use by another app` | Another app already uses port 4173 | Start with a different port: `cd "<SF>" && PORT=5000 bash start.sh`, then use `http://127.0.0.1:5000` everywhere this guide says 4173 |
| `start.sh` prints its banner, then returns to the prompt with no *SoloFactory is ready* line | Before 0.11.0-alpha.1, the server quietly skipped starting when the install folder was reached through a symlink (for example `/tmp` on a Mac) | Update SoloFactory; until then, `cd` to the real folder (`cd "$(cd "<SF>" && pwd -P)"`) and run `bash start.sh` there |
| `SoloFactory is already running at …` | A factory from an earlier window is still running | Open that address; don't start a second one |
| `ask for an invite to the AIMM repo`, or a bash `syntax error near unexpected token` / `Not Found`, right after the `gh api` line | No GitHub access to the AIMM members' repo | `gh auth login` with an account that has access, or use a zip — see **The install command** |
| `rsync: command not found` | Ubuntu missing rsync | B2 |
| `curl: command not found` | Ubuntu missing curl | B2 |
| `git: command not found` | git missing | A3 / B2 |
| `command not found` right after installing something | Shell has a stale PATH | Fresh terminal window, then retry. This resolves it the overwhelming majority of the time. |
| Windows: odd filesystem, permission or exec failures with no other explanation | Running on WSL1, not WSL2 | `wsl --list --verbose` in PowerShell; if VERSION is 1, convert per B1d |
| Windows: `'wsl' is not recognized` after `wsl --install` | Windows build too old for WSL2 | `winver`; needs Win11 or Win10 build 19041+. Windows Update first, then stop |
| Windows: nothing behaves as documented | Commands went into PowerShell instead of Ubuntu | Confirm which window; everything after B1 belongs in Ubuntu |
| Windows: `command -v claude` (or `node`, `npm`) prints a path starting with `/mnt/c/` | Ubuntu is finding the Windows copy, not a Linux one | Install the Linux one per B3 / B4, open a fresh Ubuntu window, and check again: the path must not start with `/mnt/` |
| Windows: `$'\r': command not found`, or `bad interpreter: /bin/bash^M` | A script got Windows line endings, usually because it was downloaded or unzipped on the Windows side | Re-run the install command from **The install command** inside the Ubuntu window, into the Ubuntu home |
| Windows: the server prints its address but the Windows browser cannot connect | WSL's link to Windows `localhost` stalled (untested here) | Stop the server, run `wsl --shutdown` in PowerShell, reopen Ubuntu and start again |
| Windows: `sudo apt install -y gh` says *Unable to locate package gh* | Older Ubuntu (20.04) does not carry `gh` | Install it from GitHub's Linux instructions (https://github.com/cli/cli/blob/trunk/docs/install_linux.md), or use a zip install |

**Two things you must never do to get past an error:** never delete a folder the owner did
not confirm is disposable, and never `sudo` your way around a permissions error on macOS —
use the npm prefix fix in A5 instead.

---

# New install done means all of this

This checklist is for a new install. An update is judged by **U4** instead. Do not tell the
owner they are finished until every one of these is true. Verify them
yourself; do not ask the owner to confirm them.

1. `node --version` prints v24 or v26.
2. `git --version` prints a version.
3. `command -v claude` (or `codex`) prints a path, in the same window the server starts from.
4. `<SF>/start.sh` exists.
5. `bash start.sh` prints the `SoloFactory → http://127.0.0.1:4173` line and keeps running.
6. The owner has loaded that address in their browser and seen the page, with the project
   name at the top and the Work list on the left.
7. The page shows a provider as signed in — not "Select an authenticated subscription
   provider."
8. The owner has been given the restart command, in a copy/paste box.
9. On Windows only: `wsl --list --verbose` shows the distro at `VERSION  2`, not 1.

If any one of these fails, you are not done. Fix it.
