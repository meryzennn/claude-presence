<div align="center">

# claude-presence

**Show what you're doing in Claude Desktop on your Discord profile.**

[![Download for Claude Desktop](https://img.shields.io/badge/Download-claude--presence.mcpb-6d5ae0?style=for-the-badge)](https://github.com/meryzennn/claude-presence/raw/main/dist/claude-presence.mcpb)

<sub>Windows, macOS and Linux</sub>

<img src="clawd-assets/working.gif" width="120" alt="Working"> <img src="clawd-assets/thinking.gif" width="120" alt="Thinking"> <img src="clawd-assets/waiting.gif" width="120" alt="Waiting"> <img src="clawd-assets/idle.gif" width="120" alt="Idle"> <img src="clawd-assets/chat.gif" width="120" alt="Chat">

<sub><b>working</b> · <b>thinking</b> · <b>waiting</b> · <b>idle</b> · <b>chat</b></sub>

</div>

A one-click desktop extension (`.mcpb`) for Claude Desktop. No npm install, no hooks, no background service, no telemetry.

> Unofficial. Not affiliated with Anthropic or Discord.

## Install

You need Claude Desktop and the Discord **desktop** app. The browser version of Discord can't show this card.

1. [Download `claude-presence.mcpb`](https://github.com/meryzennn/claude-presence/raw/main/dist/claude-presence.mcpb).
2. Double-click it, or drag it into the Claude Desktop window, and choose **Install**.
3. Open Discord. The card appears within about 15 seconds.

If double-clicking doesn't work, open the Extensions page in Claude Desktop's settings, then **Advanced settings** > **Install Extension…** and pick the file.

## What the card shows

| Status | When | First line | Image |
|---|---|---|---|
| Working | Claude Code is using tools | What Claude is doing, such as `Editing files with Claude` | `working.gif` |
| Thinking | Claude Code is thinking or writing | Thinking with Claude | `thinking.gif` |
| Waiting | Claude Code has replied and it's your turn | Reviewing with Claude | `waiting.gif` |
| Idle | Nothing for 2 minutes after a reply | Taking a break | `idle.gif` |
| Chat | Nothing from Claude Code for 5 minutes, and nothing still running | Using Claude Desktop | `chat.gif` |

During a Claude Code session, the second line shows the model, effort level and token count, for example `Opus 5.6 · high · 42k tokens`. Models without effort levels leave that part out. A new effort level shows once Claude starts using it, which is from your next message.

After Claude pushes, the first line says `Just shipped` for 3 minutes. After a commit, it says `Just committed` for 1 minute.

Hover over the images for more: the big one shows the session's prompts and tokens, and the small icon shows the status.

### What the token count means

`3.2M tokens` means the active Claude Code session has used about 3.2 million tokens so far (`k` is thousand, `M` is million). A token is a small piece of text, often part of a word. The count starts from zero in a new session.

| Counted | What it is |
|---|---|
| Input | Your messages, plus the files and command results Claude reads |
| Output | The replies and code Claude writes |
| Cache writes | Context saved so it doesn't have to be fully processed again |

Millions are normal. Most of it is usually files, command results and conversation history, not what you typed. After a long break the saved context expires, so it's saved and counted again.

It is **not** your all-time usage, your remaining plan limit or a cost. For your plan limits, run `/usage` in Claude Code. Cache reads and subagents that keep their own transcript aren't included, so other tools may show a different number.

## Settings

| Setting | Default | What it does |
|---|---|---|
| Card title | `Claude Desktop` | The top line of the card |
| Card image | this repo's `clawd-assets` folder | A link to one image, or to a folder with one GIF per status |
| Status icon | this repo's `status-icons` folder | The small icon in the corner. Clear it to hide the icon |
| Show project name | off | Shows your project's folder name, as in `Coding in my-app` |
| Hidden projects | empty | Folder names separated by commas, such as `secret-game, client-*`. Their name and GitHub button never show |
| Show what Claude is doing | on | Says `Editing files`, `Running commands` and so on. File names and commands are never shown |
| Show a GitHub button | off | Adds a **View on GitHub** button for your current project. You won't see it on your own card, but others will |
| Show when you ship | on | Says `Just shipped` after a push and `Just committed` after a commit |
| Show effort level | on | Shows the session's reasoning effort, such as `high` |
| Show token count | on | Shows the tokens used by the active session |
| Discord Application ID | filled in | Change it to use your own Discord application |
| `.claude` folder | found automatically | Set it only if you moved the folder somewhere unusual |

### Use your own images

Animated images are on by default. To use your own art, put `chat.gif`, `thinking.gif`, `working.gif`, `waiting.gif` and `idle.gif` in any public https folder and paste that link into **Card image**. For one image in every status, paste a link to that image. Images uploaded to the Discord Developer Portal can't be animated, which is why the card uses links.

## Control it from chat

Ask Claude in your own words:

- "Hide my Discord card for an hour"
- "Show my Discord card again"
- "Set my Discord card to: fixing the login bug"
- "Check presence status"

## How it works

```mermaid
flowchart LR
    A[Claude Desktop] -- starts --> B[claude-presence]
    C["Claude Code transcripts<br>~/.claude/projects"] -- "model, effort, tokens, status" --> B
    B -- "local connection" --> D[Discord desktop app]
    E[Public GIF link] -- "loaded by Discord" --> D
```

1. **Claude Desktop starts the extension** as a local MCP server and stops it when the app quits. That's why there's no service to manage.
2. **Every 3 seconds it looks for an active Claude Code session.** Claude Code writes each session to a transcript file on your computer. The extension reads only the lines added since the last check.
3. **It works out the status from the last line:** a tool call means working, a finished reply means waiting, and anything else means thinking.
4. **It sends the card to Discord** over the local connection the Discord app provides. It updates at most once every 5 seconds, because Discord limits how often a card can change.

**Finding your sessions** is automatic:

| System | Where it looks |
|---|---|
| Windows | `%USERPROFILE%\.claude` |
| WSL | `.claude` in each Linux home folder, for every distro that's running |
| macOS and Linux | `~/.claude` |
| Any | `CLAUDE_CONFIG_DIR`, if Claude Desktop can see it |

New WSL sessions can take up to a minute to show up. The extension checks only distros that are already running and never starts one.

**With several sessions open**, the card shows the one you last sent a message in, even while Claude works in the others. Once that session is done, the card moves to one that's still running. When more than one is running, the first line ends with a count such as `(1 of 2)`.

**The timer** works like a game's: it starts when you open Claude Desktop and goes back to zero when you quit it. Switching sessions, taking a break or moving to a regular chat doesn't change it. On most systems, closing the window only hides Claude Desktop in the tray or menu bar, so the timer keeps going until you quit from there.

## Privacy

- The card is public to anyone who can see your Discord activity. The project name is off by default.
- From transcripts, only the model, effort level, kind of tool, number of prompts, token counts, times, status and folder name are used. Your prompts, Claude's replies and your code are never stored or sent.
- To spot a commit or push, the extension checks the commands Claude runs on your computer. Only whether it was a commit or a push is kept, never the command or message.
- Projects listed in **Hidden projects** never show their name or link. The rest of the card still works.
- The GitHub button is off by default. When it's on, the project's address is read from `.git/config`, and a private repo's name will be visible in the link.
- The extension makes no network requests. It talks only to the Discord app on your computer, and Discord loads the image from the link you set.
- Your hide and custom text choices, and the time you opened Claude Desktop, are saved in `~/.claude-presence`. Delete that folder after uninstalling to remove everything.

## Limits

- `Just shipped` appears only for commits and pushes Claude makes, not ones you run in your own terminal.
- Extensions can't see the model or content of regular chats, so that card shows only the timer.
- Claude Code sessions in a terminal or IDE show up too, but only while Claude Desktop is open.
- Permission prompts aren't written to the transcript, so the card keeps its last status while one is open.
- While a background command runs, the card says `Running a background task`. After 30 minutes it stays only if the command is still writing output, so a dev server you left on doesn't keep the card busy.

## Troubleshooting

Ask Claude to **"check presence status"** first. It reports the connection, the current status and any error.

| Problem | Try this |
|---|---|
| No card at all | Check that the Discord desktop app is running and that activity sharing is on in Discord's privacy settings |
| "Can't find the Discord desktop app" | Open Discord and wait 15 seconds |
| Card shows, but the image is missing or broken | Open the image link in a private browser window. If you can't see it there, Discord can't either |
| An old image keeps showing | Discord caches images by link. Rename the folder and update **Card image** |
| A Claude Code session never shows up | Ask for the presence status and look at `sessionFoundIn`. If it's empty while Claude Code is busy, set the **.claude folder** setting yourself. In WSL that's `\\wsl.localhost\<distro>\home\<user>\.claude` |

## Develop

```sh
git clone https://github.com/meryzennn/claude-presence.git
cd claude-presence
npm test       # runs the extension against a fake Discord
npm run pack   # builds dist/claude-presence.mcpb
```

| File | Job |
|---|---|
| `server/card.js` | What the card says. Start here to change the wording |
| `server/image.js` | Picks the image for the current status |
| `server/locate.js` | Finds the `.claude` folders on Windows, WSL, macOS and Linux |
| `server/transcript.js` | Reads the model, effort, tokens and status from transcripts |
| `server/hidden.js` | Checks the hidden projects list |
| `server/shipped.js` | Spots commits and pushes |
| `server/github.js` | Finds the project's GitHub page for the button |
| `server/discord.js` | Talks to Discord over local IPC |
| `server/mcp.js` | The MCP protocol over stdio |
| `server/store.js` | Shared state, so only one copy controls the card |
| `server/index.js` | Settings, main loop and tools |

Publishing a fork? Create an application in the [Discord Developer Portal](https://discord.com/developers/applications) and put its ID in `manifest.json`. Change the default `large_image` link there too, so your fork uses its own images.

## License

[MIT](LICENSE)
