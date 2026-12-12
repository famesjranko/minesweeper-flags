<p align="center">
  <img src="./assets/readme/hero.svg" width="100%" alt="Minesweeper Flags: the word FLAGS dug out of a blue Minesweeper board. Two players, one shared board, most mines wins.">
</p>

<div align="center">

[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev)
[![Vite](https://img.shields.io/badge/Vite-7-646CFF?logo=vite&logoColor=white)](https://vite.dev)
[![Node](https://img.shields.io/badge/Node-22-5FA04E?logo=nodedotjs&logoColor=white)](https://nodejs.org)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![WebRTC](https://img.shields.io/badge/Direct_match-WebRTC-333333?logo=webrtc&logoColor=white)](docs/p2p-architecture.md)

</div>

This is an homage to the MSN Messenger game I used to play with friends back in the day. Play a local match against the bot, or play realtime competitive Minesweeper with room chat. It runs in the browser.

[Play the live demo](https://minesweeper-flags-demo.onrender.com/). Invite a friend or use two browser sessions. It runs on Render's free tier, with space for four rooms. The server can take about a minute to wake up, and games and chat can be lost when the free state store restarts. See the [demo deployment and limits](docs/render-demo.md) for details.

## How to play

- On the home page, choose **Solo** for a local match or **With a friend** to create or join a room.
- A solo match is you against the bot on the board size you choose. The bot uses revealed clues and claimed mines to make certain claims where it can, then ranks likely mines. Its bounded heuristic can make estimated moves instead of fully solving every position.
- Pick the bot's level before you start: Easy reads each clue on its own, Normal reads every clue it can see, and Hard works out the odds across the whole board. The browser remembers your last pick.
- Solo matches run in the browser. They need no API, model download, or game backend. Progress is kept in `sessionStorage`, so it can survive a reload in the same tab. A saved record that cannot be restored starts a fresh match. If the browser cannot save progress, the current match continues without reload recovery. Closing the tab ends that session.
- One player creates a friend room or hosts a direct match.
- The other player joins with an invite link, an invite code, or a direct-match join URL.
- The host chooses the board: 20×20 with 79 mines, 24×24 with 115, or 30×30 with 179.
- Both players share the board and take turns. Find a mine and you claim it. The first player to claim more than half the mines wins: 40, 58, or 90.
- Each player gets one 5×5 bomb as a comeback move. It unlocks only while that player trails by 6, 9, or 14, depending on the board.
- Chat stays with the room through reconnects and rematches.
- Sound effects play for reveals, flags, bombs, your turn, chat messages, resigning and the result, and the speaker button in the header mutes them (the browser remembers the choice). On your turn, the tile under the cursor lights up.

A static frontend still needs its first download.

<p align="center">
  <img src="./assets/readme/showcase.png" width="100%" alt="The lobby with the board size dropdown beside Create room, next to a live match with the board on the left and the scores and room chat beside it.">
</p>

## Server and direct-match deployments

One codebase builds two product shapes. `VITE_DEPLOYMENT_MODE` selects the shape at build time.

| Shape             | Mode     | Who owns the game                                                                                                                                                  |
| ----------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Hosted server** | `server` | A Node WebSocket server in `apps/server` runs rooms, matches, and chat. Players share invite links or codes.                                                       |
| **Direct match**  | `p2p`    | The host's browser runs the match over a WebRTC data channel. A small HTTP signaling service in `apps/signaling` only brokers the connection and short reconnects. |

"Direct match" is the product name. `p2p` is the technical mode name. They are the same thing.

These are operator build choices. They do not change the **Solo** or **With a friend** player choice on the home page.

## How it works

```text
apps/
  client/         React + Vite frontend (server and p2p builds)
  server/         Node + ws realtime server (hosted flow)
  signaling/      HTTP signaling service (p2p flow)
packages/
  game-engine/    Pure game rules and board logic
  shared/         Schemas, DTOs, and protocol types used by every app
```

- The game rules are pure and deterministic. The same engine runs on the server and in the host browser.
- The client is transport-neutral. Its controller sends the same commands and receives the same events over a `ws` socket or an `RTCDataChannel`.
- In direct-match mode, `P2PHostOrchestrator` in the host browser owns the room, match, and chat state. Guests reconnect into the host.
- The signaling service never stores gameplay state. It holds only offer/answer rendezvous rows and short-lived reconnect control sessions.
- Both services validate input against `packages/shared` schemas. They also apply per-IP rate limits and an origin allowlist. Redis-backed state is optional.

[`docs/p2p-architecture.md`](docs/p2p-architecture.md) covers the direct-match design in full: the handshake, reconnect control sessions, duplicate-tab displacement, and recovery storage.

## Quick start

You need Node and npm. Docker is needed only for the Compose stacks.

```bash
make install
make dev        # hosted server flow: server + client in watch mode
make p2p-dev    # direct-match flow: signaling + client in watch mode
```

Open the Vite URL that the command prints. To play against yourself, open a second tab and join the room.

To run the full stack in containers, use `make compose-up` (hosted) or `make compose-p2p-up` (direct match), then open `http://localhost:8080`.

## Development

```bash
make help       # list every target
make format     # apply formatting and safe lint fixes (Biome)
make lint       # check formatting, lint rules, and size and complexity limits
make typecheck  # type-check every workspace, tests included
make build      # build every workspace locally
make test       # workspace tests and deployment safeguards
make check      # all of the above, the build, and Compose config validation; CI runs this
make images     # build every Docker image, including the p2p client; CI runs this too
```

`make install` also installs the Git hooks. The pre-commit hook formats and lints the staged files. The pre-push hook runs `make typecheck test`. To hide the formatting commit from `git blame`, run `git config blame.ignoreRevsFile .git-blame-ignore-revs`.

There are also per-workspace targets: `make test-client`, `make test-server`, `make test-signaling`, `make test-shared`, and `make test-engine`.

Before a public deploy, test a parity stack. These stacks match the public deployment shape, with split origins and Redis.

- `make compose-public-up` (hosted) runs with built-in localhost defaults.
- `make compose-public-p2p-up` (direct match) fails fast until you set `VITE_P2P_SIGNALING_URL`, `SIGNALING_ALLOWED_ORIGINS`, and `CSP_CONNECT_SRC`. Start from [`deploy/container/public.p2p.env.example`](deploy/container/public.p2p.env.example).

## Configuration

- [`docs/config-reference.md`](docs/config-reference.md) lists every environment variable, make target, Compose stack, and health endpoint, with recipes.
- [`deploy/container/README.md`](deploy/container/README.md) covers the public and parity Compose overlays.
- [`docs/render-demo.md`](docs/render-demo.md) covers the free hosted demo, the manual `deploy` workflow, local `make deploy-plan` / `make deploy` controls, limits, and deploying a fork with your own URLs.
- Example env files: [`apps/server/.env.example`](apps/server/.env.example), [`apps/client/.env.example`](apps/client/.env.example), [`apps/client/.env.production.example`](apps/client/.env.production.example), [`deploy/container/public.env.example`](deploy/container/public.env.example), and [`deploy/container/public.p2p.env.example`](deploy/container/public.p2p.env.example).

Public mode (`DEPLOYMENT_MODE=public`) fails fast unless Redis, an explicit origin allowlist, and `TRUST_PROXY=true` are set.

## Limits

- Deployments are single-instance. Cross-instance fanout is not implemented, so horizontal scaling needs more work.
- Public deployments should use Redis-backed state.
- Direct matches need the two browsers to reach each other over WebRTC. Configure STUN servers with `VITE_P2P_STUN_URLS`.

## License

The code is released under the [MIT License](LICENSE). Minesweeper Flags was originally a Microsoft game for MSN Messenger. This project is an independent fan rebuild and is not affiliated with or endorsed by Microsoft.
