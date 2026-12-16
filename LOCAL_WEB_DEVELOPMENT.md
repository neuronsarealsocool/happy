# Local Web Development

Run `start-local-web.cmd` from the repository root to start Agentic Messenger at:

`http://localhost:8081`

The local frontend uses Expo hot reload and the normal hosted Happy backend. It
does not deploy or modify the here.now site. Since localhost has its own browser
storage, pair it with the mobile app once; the local login then persists in Edge.
The launcher starts Expo from `packages/happy-app` and opens the browser after
the app server is ready.

Press `Ctrl+C` in the server window to stop it. Pass another port as the first
argument when 8081 is occupied, for example `start-local-web.cmd 8082`.

Publish to here.now only when a local change has been checked and is ready for
the live site.

## Happy Agent on Windows

Sign in to the Happy CLI and your model provider on the host PC. Install the
[official Windows x64 Happy Agent](https://github.com/slopus/happy-agent/releases/tag/v2026.12.3)
after checking its published SHA-256. Set `HAPPY_AGENT_BIN` to the extracted
executable or place it at
`%LOCALAPPDATA%\AgenticMessenger\happy-agent\happy-agent.exe`.
The launcher starts it if installed and stopped. A running agent is left alone.
Without it the other session types still work. Stopping Metro leaves the agent
running; use the executable's `stop` command to stop it separately.

In **New session**, select the paired machine, **Happy Agent**, and a model.
The picker uses that agent's advertised models; provider access is still required.
The Expo offline flag skips development-server network checks, not Happy sync.

## Desktop previews

Open an HTML artifact or press `Alt+Shift+V` to toggle the latest preview.
On localhost the development server assigns a temporary isolated origin per
preview. The selected document's directory is the site root. HTML, CSS, scripts,
images and other web assets are fetched through the session's read-only file RPC.
Reload to fetch edits. Closing the pane releases the site. Use trusted project
folders: other web assets in the same directory can be read by the page.

This ports the [Happy Desktop](https://github.com/slopus/happy-desktop/tree/v2026.12.3)
HTML proxy and framed browser navigation, not Electron itself. The web renderer
uses iframe sandboxing and a content security policy instead of a private Chromium
profile. Standalone static deployments don't have the local proxy, so HTML there
uses an isolated single-file fallback. Some external sites block embedding;
use **Open externally**. Back and Forward track URLs entered in the pane, not
cross-origin redirects. The Files tab still requires the session's file browser
and shell capabilities; HTML preview only needs file reading.
