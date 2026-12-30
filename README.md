# Cursed!

A real-time multiplayer arena tag & survival web game.

## Planned Gameplay

- **Don't stay cursed:** One player becomes **Cursed**, while monsters hunt whoever holds the curse.
- **Pass the curse:** Tag another player to pass the curse (with a brief tag-back immunity window).
- **Survive:** Get caught by a monster and you're eliminated. A round ends when everyone is out or its configured time runs out.
- **Monsters & Powerups:** The planned roster includes classic archetypes from the original (**Basic, Jumper, Glutton, Ghost, Possessor, Speed Demon, XLR8R, Hook**), more horror monsters, and additional arena powerups (**Size**, **Trap**, **Forcefield**).

## Tech Stack

- **UI & Lobby (`src/client/`):** React 19, TypeScript, Vite, Tailwind CSS
- **Arena Renderer:** PixiJS v8 running outside React's render cycle (WebGL with a Canvas 2D fallback)
- **Multiplayer Backend (`src/worker/`):** Cloudflare Workers, Hono, and SQLite-backed Durable Objects via `partyserver` (with `partysocket` on the client)
- **Shared Code (`src/shared/`):** Arena geometry, shared character stats and mods, player and enemy mechanics, deterministic match simulation, and message schemas
- **Audio:** Howler.js playing effects synthesized in `src/client/sound.ts` (no audio files), with a mute toggle
- **Music & Stats (planned):** Howler.js for tension music; Durable Object SQLite / Cloudflare D1 for team leaderboards

## Project Structure

```text
src/
├── client/   # React lobby and canvas renderer
├── worker/   # Cloudflare Worker and partyserver Durable Object game rooms
└── shared/   # Match simulation, arena geometry, room codes, and WebSocket protocol
```

## Local Development

Requires **Node.js 22.12+ on Node 22, Node 24, or Node 26+** and **Corepack** (`corepack enable`; install Corepack separately if your Node distribution does not include it). Everything (frontend HMR + local Cloudflare Workers & Durable Objects via `workerd`) runs in one command:

```bash
pnpm install
pnpm dev
```

Open [http://localhost:5173](http://localhost:5173) in 2–4 browser tabs to test real-time multiplayer locally.

Player sprites are adapted from CraftPix's free Forest Ranger, Chibi Valkyrie, Fallen Angel, Dark Oracle, and Seer packs under its [Freebie license](https://craftpix.net/file-licenses/). The fallback soldier is from [Zerie's Tiny RPG Character Asset Pack 01](https://zerie.itch.io/tiny-rpg-character-asset-pack). Enemy sprites are adapted from CraftPix's free golem, skeleton crusader, orc/ogre/goblin, and Zombie Villager Chibi packs under the same Freebie license.

Each player starts with a random character on joining the room and can choose from ten skins in the grid above their lobby name. The selected character is highlighted, and every player's portrait appears beside their name. Selections are shared with the room and kept through match starts, respawns, rematches, and room restarts; duplicates are allowed. Characters cannot be changed during a match. Skins are cosmetic and do not change stats or collision sizes. The lobby preloads every skin. Player skin IDs live in `src/shared/playerSkins.ts`, with artwork registered in `src/client/playerSkins.ts`. Skins travel with full roster snapshots, not movement deltas or compact ticks.

The arena background is composed from Szadi art's public-domain RF Catacombs tiles. Walls constrain movement, and characters and pickups spawn inside them.

Enemy names select their visual skins: `golem-1`, `golem-2`, `golem-3`, `skeleton-1`, `skeleton-2`, `skeleton-3`, `orc`, `ogre`, `goblin`, `zombie-1`, `zombie-2`, and `zombie-3`. Zombie rounds cycle through all three villager variants without changing their stats or random spawning behavior. The registry is in `src/client/enemySkins.ts`. Unknown names or failed loads use a purple marker; skins do not affect gameplay. The lobby loads and warms every registered skin. Enlarged enemies use smooth filtering to reduce pixelation; the original frames are raster images, so this cannot restore detail missing from the source.

To prepare another CraftPix character, pass its `PNG Sequences` directory and the destination WebP to the Sharp-based sprite tool:

```sh
pnpm sprites:prepare "/path/to/Ogre/PNG/PNG Sequences" src/client/assets/ogre.webp
```

It selects every second idle frame and every third walking frame, crops all selected frames using one shared transparent boundary to preserve animation alignment, and fits the artwork inside 42×42 pixels. The output is a lossless strip of 9 idle and 8 walking 48×48 frames. Add the resulting file to `src/client/enemySkins.ts` for an enemy, or register its ID and artwork in the player skin registries for a player.

Player pickers and roster portraits use separate 256×256 WebP images generated directly from the original artwork, rather than enlarging gameplay frames. Pass an optional third path to generate a portrait alongside the gameplay strip, then register it in `playerPortraits` in `src/client/playerSkins.ts`:

```sh
pnpm sprites:prepare "/path/to/Seer_1/PNG/PNG Sequences" src/client/assets/seer-1.webp src/client/assets/seer-1-portrait.webp
```

Each player receives a random adjective-animal name on connection, which they can edit in the room. Names must contain 1–32 characters, may be duplicated, and are reassigned on reconnect. In the arena, each visible player is labeled with their name, even without sprites. Once all connected players are ready, anyone can start the room. Joining a game in progress, including after a refresh or reconnect, places you in the room as a spectator until the next game. Disconnecting forfeits your current game. The room resets when everyone leaves. Rooms display the latest server-broadcast state for debugging, including PartySocket connection IDs, which are not authenticated identities. The debug view does not expose Durable Object internals or storage.
If the connection drops, room controls are disabled and the last snapshot may be stale. You can return to the room from the game and leave the room. Movement inputs that arrive after the match ends are ignored.
The lobby loads PixiJS, warms the selected sprite sheets, and builds the reusable arena scene using the lobby roster and shared pickup and monster definitions. You can ready up once that is done. Only the server's start snapshot supplies actual spawn and pickup positions and the curse holder. The hunt starts after participating clients render and acknowledge the opening frame. Foreground tabs give it a chance to paint; background tabs render it once without waiting for animation frames. If someone disconnects or takes more than five seconds, the room cancels the start instead. Every level begins with a three-second pause (`LEVEL_INTERMISSION_MS`) showing its goal, duration, and a short `briefing` of what to expect; nobody moves and the level clock does not run until it ends. The cursed player has a pulsing amber glow with rising sparks, and sees "You are cursed!" above the arena. With reduced motion enabled, the glow stays steady and the sparks are hidden. Touch another player to pass the curse; the previous holder is immune to receiving it for 1.5 seconds. Monsters chase the cursed player and cost anyone they touch one health. Players start with one health and spectate when it reaches zero; if the cursed player is eliminated or leaves, another surviving player is chosen. Players and enemies spawn at random spots inside the arena, with at least 30 arena pixels between their collision circles. If a player survives a hit, only that player finds a new spot under the same rules; other players and enemies are not reset. Move with WASD or the arrow keys. The server simulates movement, enemy pursuit and collisions, and the canvas draws the latest positions as they arrive. The curse currently has no effect on speed.
When the cursed player respawns, the curse is randomly reassigned to another survivor. If no other player survives, the respawning player keeps it.

Monsters briefly show floating exclamation marks when they acquire a visible curse holder, including when they spawn, the curse changes hands, or the holder becomes visible. All-Seeing lets a monster acquire an invisible target. Invisible monsters remain hidden from viewers without All-Seeing; reduced motion keeps the cue still.

Players moving faster than the base speed leave a translucent white trail that grows with their server-computed movement speed, including sprinting and speed effects, and clears when they stop or respawn. The trail uses gameplay snapshots, sends no extra input messages, and is disabled by the reduced-motion preference.
Life, shield, haste, snare, invisibility, all-seeing, magnetism, and disorientation pickups use heart, shield, lightning bolt, trap, purple cloak, eye, magnet, and mushroom sprites. Other pickups use a shared beaker with liquid tinted by mod name. The HUD shows one heart with a health-count badge alongside active mod icons. Fractional health is shown exactly in the badge, and a heart below one health is partially filled. Active mods use stack badges and countdown rings; their tooltips and accessible labels include the combined effect and remaining seconds. Collecting another stack refills the ring to represent the new combined remaining duration. Configure appearances in `src/client/modAppearance.ts`; unknown mods use gray. If artwork cannot load, potion or colored markers remain visible.
The button at the bottom of the arena sidebar returns you to the room. **Leave Game (Forfeit)** forfeits the match immediately but keeps you in the room as a spectator; spectators and players viewing the results can use **Exit** to return without leaving the room. In Party, a level ends when only one player is left standing (solo, when you are eliminated) or its configured duration expires; eliminated participants return for the next level, while forfeited players and late spectators stay out, and the match ends after Capture the Flag. Each level's winner earns a crown: the last survivor, or on Capture the Flag the survivor who held the flag longest. Players who go out together, or are still tied when time runs out, each get one. The arena sidebar lists everyone's crowns, and whoever has the most after the last level wins the party; ties are shared. In Zombies, only surviving players advance when a round expires, and the match ends when no players remain alive. Everyone must ready up again before starting another game.
The arena view scales down to fit the browser without changing the playfield's proportions, and stops growing at a laptop-sized width on larger displays. Where there is room for a sidebar, it matches the arena height and the two stay centered together. On narrower screens, the sidebar stacks below the arena. Your health and active mods, or spectator status, appear above the message board during play. Instant pickups such as extra health do not occupy a separate mod icon. The board shows the last eight server-confirmed events: enemy spawns (`golem-1 spawned`), pickups collected by players or enemies, new curse holders, respawns after surviving a hit, eliminations (including forfeits and disconnects), and the match result. Spectators joining in progress see the same recent history. Connection warnings and room errors appear on the board when it is visible, without becoming part of match history. The board remains visible on the arena results screen and starts fresh each match. History lives in memory only, and events travel separately from gameplay snapshots.
The clock at the top of the sidebar shows minutes, seconds, and milliseconds (for example, `1:02.345`). In untimed levels it shows your time survived, counting through respawns and freezing when you are eliminated or the match ends. Timed levels show the time remaining, even for spectators. The clock resets each level.
Each player and enemy has a server-controlled `velocity` in arena pixels per second, initially 100 for players and 67.5 to 82.5 for each default enemy. Their `acceleration` is the percentage by which speed grows per second while moving: 0% for players and approximately 2% for default enemies. Enemy stats are sampled independently when they spawn. Growth compounds over time; gained speed remains when movement stops or a player respawns. Movement speed is floored at zero. A temporary velocity boost contributes to acceleration while active, and its original amount is removed when it expires. Acceleration values must be finite and nonnegative; acceleration mods add or subtract percentage points.

Hold either Shift key with a movement key to sprint at 1.5 times your current speed. Sprinting drains a full stamina bar in four seconds; otherwise it refills in five seconds. At zero stamina, sprinting is disabled and movement speed falls to 75% until stamina is full again. The bar refills in yellow while exhausted and turns green when sprinting is available again. Holding Shift resumes sprinting after exhaustion. Stamina and exhaustion carry through a respawn, and reset at the start of a level or after a server restart.
One randomly chosen shield, haste, invisibility, magnetism, life, snare, or disorientation pickup spawns approximately every four seconds. Shield, haste, invisibility, and magnetism have a 40% chance of being hidden; life, snare, and disorientation have a 60% chance. Haste grants players or monsters +50 velocity for 15 seconds. Snare puts players in an **ensnared** state: movement and sprinting are blocked until they repeatedly tap **Space** to fill the escape progress bar. Each distinct press adds 20 percentage points; progress continuously drains by 15 points per second, so faster tapping escapes sooner and slow tapping may make no headway. Holding Space does not count as repeated presses. Snares do not expire for players; collecting another resets escape progress, while respawning clears ensnarement. Haste remains independent and continues counting down while ensnared. Monsters retain the timed snare effect (-999 velocity for 3 seconds); negative velocity never makes them move backwards. Escape progress is entirely client-side, so each tap fills the meter immediately without waiting for a server snapshot. The meter disappears immediately at 100%, even while the server's escape confirmation is still in flight. Only completion sends a message to release the player's movement lock on the server; the server trusts the client rather than verifying tap speed. The message identifies the snare so a delayed escape cannot release a different trap.

Invisibility lasts 15 seconds for players or monsters. Invisible players see themselves translucent; other invisible characters are hidden unless the viewer has All-Seeing, which reveals them translucently. When configured, All-Seeing also reveals the contents of hidden pickups to its player holder and lets a monster chase an invisible curse holder. Other monsters slowly circle instead of chasing while the cursed player is invisible, without accelerating; contact still causes damage and invisible players can pass or receive the curse. Magnetism adds one magnetism for 10 seconds to players or monsters: nearby pickups accelerate toward them, with a stronger pull at closer range. Stacking increases the pull and reach; competing magnets exert combined forces, and pickups slow down after leaving a field. Pickup motion is server-authoritative. Disorientation reverses a player's movement controls for 5 seconds; further stacks extend the duration. Monsters can collect it, but their AI has no player controls to reverse. Life permanently adds one health for the current round; monsters consume health pickups without an effect and do not seek them out.

Shield protects for 10 seconds against monster hits, incoming curse tags, and pickups explicitly marked as shield-blockable, including snares and disorientation. Blocked pickups are consumed; beneficial pickups still work. Shield stacks extend its duration and do not cleanse existing effects or remove an existing curse. Initial curse assignment and reassignment after a death or disconnect can select shielded players. Monster hits are processed before pickups each tick; simultaneous pickups are processed in their existing order. Monsters can also collect shields, and the Mine Field enemy is permanently shielded.
In the lobby, any player can choose Party, Zombies, Tutorial, or Free Play before starting; the choice is shared by the room and defaults to Party. Free Play adds shared lobby settings: number of rounds (1, 3, 5, or 10), round duration (or no limit, which plays until one player is left), mod spawn rate (or off), enemy spawn rate (each round starts with one enemy; extra spawns can be off), enemy acceleration (percent speed gained per second), and enemy velocity. Rounds award crowns exactly as in Party, and the settings reset when everyone leaves. Party plays Mine Field, Speed Demon, Minions, Glutton, Squeeze, and Capture the Flag once each, then ends. Glutton has one enemy that grows by 5 arena units per second, with Haste pickups spawning about every 5 seconds. Squeeze has one large enemy and the same Haste spawns, while every wall closes in by 2 arena units per second until it has moved 100 units; players and enemies are pushed along. Pickups stay where they are, so any the walls cover before they are collected become unreachable. Custom levels can set this with `squeeze: { speed, limit }` (`limit` is at most 150). Capture the Flag lasts 45 seconds. In Capture the Flag the curse is the flag: touching the holder takes it, enemies chase the holder, and the survivor who held it longest when time runs out wins. Zombies uses progressively larger 20-second rounds. Tutorial has eight 10-second pickup levels and ends after the final level or when everyone is eliminated. The mode cannot be changed during a match. Each room consumes a fresh iterator one round at a time, including when restoring its current level after a restart. A new level resets participants' health, mods, stamina, and positions and chooses a new curse holder; Zombie players eliminated in earlier rounds remain spectators. Matches can supply a config to `createGame(players, random, config)` with an `enemies` iterable (each enemy has a `velocity` and optional `name`, `acceleration`, `size`, `growth`, and innate `shielded` flag) and a `mods` iterable. Enemy names default to `enemy`, may be shared, and cannot be blank; the message board uses them for spawn and pickup announcements. Character size defaults to 24 arena units, the width of an enemy sprite frame; size scales sprite artwork, collision radius, and wall and spawn clearance together. Player definitions may also specify a size and growth rate. Growth is a nonnegative finite number of arena units per second, applies even while stationary, and stops at the maximum size of 356. Characters are kept inside the arena as they grow. Sizes must be positive and at most 356 arena units. Each mod has a `name`, exactly one effect property (`velocity`, `acceleration`, `health`, `magnetism`, `visible`, `allSeeing`, `reverseControls`, or `shielded`), and a `time` in seconds. Set `blockedByShield: true` on a mod to make its pickup ineffective against shielded characters; this is explicit, not inferred from stat values. For example, `{ name: "damage", health: -1, time: null, blockedByShield: true }` is blocked, but an unmarked negative-health mod is not. The message board uses the mod name for pickup announcements. A numeric value adds to the stat (negative values subtract); setting or scaling numeric stats is not supported. Magnetism starts at zero; only positive values attract pickups. A `visible: false` mod temporarily hides the character; its duration must be positive, and visibility returns when all invisibility effects expire. An `allSeeing: true` mod temporarily lets players reveal hidden pickups and invisible characters, and lets monsters chase an invisible curse holder. A `reverseControls: true` mod temporarily reverses player movement input. A `shielded: true` mod grants temporary shield protection. `time: null` applies numeric changes permanently without tracking an active mod. Temporary mods with the same name merge: their remaining times and numeric values add, and the HUD counts the collected stacks until the merged effect expires. A `null` numeric stat value locks that stat against gameplay changes until the mod expires; lock durations stack. Permanent locks are not supported. Mod applications and expirations bypass locks, so a temporary health mod expiring to zero still eliminates the player. A mod name must consistently target the same stat and use either numeric values or a lock. A character without the target stat consumes the pickup without an effect. Pickup appearance is configured separately in the client.
Losing health clears all active temporary mods and reverses their stat changes; permanent changes remain. This also applies to health lost from pickups or expiring mods. Removing temporary health can eliminate a player if none remains. A shield still prevents enemy hits without clearing mods.

Enemy size, velocity, and acceleration can instead use `ish(value, spread)` from `src/shared/ish.ts`. The spread defaults to 10% of the absolute value, so `ish(50)` samples uniformly from 45 inclusive to 55 exclusive; `ish(2.5)` samples from 2.25% inclusive to 2.75% exclusive. A zero spread returns the exact value. The entire range must satisfy the stat's limits. Sampling uses the injected random source when enemies are created, not on each tick; restored games resample enemies.

Level configs can set `duration: 60` to end the level after 60 seconds; omit it for an unlimited level. Duration must be a positive finite number of seconds. Players continue until eliminated or the configured duration expires. Level configs can use the numeric `SPEED` and `SIZE` presets from `src/shared/levelStats.ts` directly or with `ish`, for example `velocity: ish(SPEED.fast)` and `size: SIZE.large`. Speeds are arena units per second: players use normal, sprinting reaches fast, and default enemies are between slow and normal.

`zombies()` from `src/shared/games` defines a lazy, restartable level set. Its 20-second rounds spawn the round number squared in zombies (1, 4, 9, ...), moving at roughly `SPEED.slow` (each zombie varies by up to 10%) with no acceleration and using the standard pickups. Level configs and enemy definitions are generated only when consumed, with no retained history. Only the active simulation needs memory proportional to the current zombie count. Do not spread or convert the unlimited level set into an array. Lobby rendering warms a finite set of pickup appearances instead of enumerating future rounds.

`tutorial()` from `src/shared/games` supplies eight 10-second pickup levels. It can be selected in the lobby. The All-Seeing level includes invisibility pickups so players can try revealing each other.

```ts
import { zombies } from "./src/shared/games";

const rounds = zombies()[Symbol.iterator]();
const next = rounds.next();
if (!next.done) {
  const state = createGame(players, random, next.value);
}
```

| Speed preset | Units/sec | Size preset | Units |
| ------------ | --------: | ----------- | ----: |
| `verySlow`   |        25 | `verySmall` |    12 |
| `slow`       |        50 | `small`     |    16 |
| `normal`     |       100 | `normal`    |    24 |
| `fast`       |       150 | `large`     |    36 |
| `veryFast`   |       200 | `veryLarge` |    48 |
|              |           | `ludicrous` |    72 |

For enemies that spawn immediately, use `repeat()` from `src/shared/repeat.ts`:

```ts
enemies: repeat(5, () => ({
  name: "golem-1",
  velocity: ish(50),
  acceleration: ish(2.5),
})),
```

It defines entries lazily and can be iterated again for previews, matches, and restoration; all five enemies still spawn at the start. Keep the callback deterministic and free of side effects, since it runs on each iteration. Custom enemy arrays also work. Any custom iterable must likewise produce a fresh sequence on each iteration.

Mods can mix individual definitions with `repeat()`:

```ts
mods: [
  repeat(4, () => ({ name: "haste", velocity: 50, time: 10 })),
  { name: "life", health: 1, time: null },
],
```

These are also defined lazily but all spawn at the start. Mod iterables and callbacks must be reusable and deterministic for previews, matches, and restoration.

Add `hidden: true` to any mod definition (for example, `{ name: "haste", velocity: 50, time: 10, hidden: true }`) to show a mystery box in the arena. Alternatively, `hidden: chance(0.5)` (from `src/shared/chance.ts`) gives each spawned pickup a 50% chance of being hidden. Probabilities range from 0 to 1 inclusive and are sampled independently using the game's injected random source. Players with All-Seeing see its normal icon through a translucent box before collection; everyone sees the pickup's normal effect and icon on collection. Omit `hidden` or set it to `false` for the usual icon. This only disguises the arena artwork; snapshots still contain the mod's identity and the resolved boolean.

On collection, every pickup briefly reveals its icon and name, floating upward and fading out. With reduced motion enabled, the reveal stays still.

Use `every()` for timed pickups, for example:

```ts
mods: [every(3, { name: "life", health: 1, time: null })],
```

The first pickup appears after three seconds; further pickups appear every three seconds whether previous ones were collected or not. `every(ish(3), ...)` independently varies each delay. Scheduled pickups appear at random positions and can be collected starting on the next tick. Like enemy schedules, they stop at match end and reset on room restoration.

Use `sample` for immediate or scheduled pickups, just as for enemies:

```ts
mods: [every(ish(3), sample([
  { name: "life", health: 1, time: null },
  { name: "haste", velocity: 50, time: 10 },
]))],
```

Each spawn chooses independently. All alternatives are validated together, and the lobby warms the appearance of every possible pickup.

The default enemy list uses `every` from `src/shared/every.ts` and `sample` from `src/shared/sample.ts`:

```ts
enemies: [every(ish(5), sample([
  { name: "golem-1", velocity: ish(50), acceleration: 2 },
  { name: "ogre", velocity: ish(50), acceleration: 2 },
  { name: "goblin", velocity: ish(50), acceleration: 2 },
]))],
```

This example shows three of the nine default skins. `sample` describes a nonempty array of equally likely choices; the simulation chooses independently at each spawn using its injected random source. It also works for immediate enemies, for example `enemies: [sample([{ name: "golem-1", velocity: 50 }, { name: "ghost", velocity: 40 }])]`. All choices are validated before the game starts.

Each delay is sampled independently, including the first; `every(5, ...)` uses an exact interval instead. The game assigns each enemy a unique ID (`enemy-1`, `enemy-2`, and so on) within its level when it spawns. Spawned enemies use a safe position and their stats are sampled at spawn time. Intervals are in seconds and their entire range must be at least one simulation tick; spawning happens at the end of the tick reaching the deadline. If no safe position is available, the server logs a warning and retries after a newly sampled interval rather than accumulating missed spawns. No extra timers are used. A room restart resets the schedule along with enemies and pickups, consistent with the prototype's current restoration behavior.
Sprites are centered on their collision area. Enemy hits require five arena pixels of overlap between hit areas; shields still block hits. The amber curse glow and translucent blue shield bubbles are visual effects only. Curse transfers and pickup collection also require five arena pixels of overlap. Enemy hit areas are rounded footprints fitted to the visible body rather than the padded sprite frame. They scale with the enemy and can reach players at walls and corners while staying inside the arena. Pickups still use an 18-pixel collision diameter to make them easier to collect without a separate collision rule. Arena walls still stop movement at the boundary.
For a damaging enemy hit, the arena briefly shows a single marker where the characters overlapped on the server, even if the player has already respawned or been eliminated. The marker is visual only and doesn't change hit timing or movement.
Idle lobbies can hibernate with connected sockets. The simulation loop stops when the game ends or everyone leaves. If the object restarts unexpectedly during play, it restores the current level and saved player spawn positions, then spawns enemies and pickups anew. It does not restore current positions, remaining health from enemy hits, curse transfers, immunity, or mods. This is not match persistence or player resumption.

The WebSocket sends full snapshots for joins, gameplay state changes, and explicit resyncs. Between them it sends changed player and enemy positions and sizes, addressed by roster index; positions are rounded to 0.1 arena pixels. The server still simulates and checks collisions at full precision at 30 Hz. The debug panel refreshes at most ten times per second; enemy speed and acceleration in that panel come from the last full snapshot.

The arena renders the latest authoritative positions by default. To compare with experimental local prediction and buffered remote interpolation, use `?smoothing=on`; `?smoothing=off` still explicitly selects the default. Measure cold-cache **lobby entry → Ready enabled** as well as **Start → first painted arena frame**, then measure steady-state **WebSocket payload bytes per second** at the same room size and input workload and **input → first authoritative movement update** separately. This switch changes rendering only, not the network protocol or simulation.

### Production Network Benchmark

```bash
pnpm bench:network --url https://monster-tag-game.tylerstephens814.workers.dev > prod.json
pnpm bench:network --url http://localhost:5173 > local.json
jq '.summary' prod.json
```

Run both from the same machine and network. Each run uses five fresh solo rooms by default (`--trials 1-20`), pairs eight lobby WebSocket pings with HTTP requests to the Worker-only `/api/` route, and sends one move while recording the first 60 server ticks of each match. It acknowledges the prepared arena immediately: this is a transport benchmark, not a measure of browser download, GPU work, or first paint. Spawn positions vary as in normal play; early eliminations and failures remain in the report, and errors or unclosed sockets give a nonzero exit status. It uses no credentials, changes no deployment settings, and closes each room before starting the next.

The JSON records the client asset fingerprint, HTTP and WebSocket ingress (`cf-ray` when available), raw samples, and p50/p95/max with sample counts. Use the same Node version for comparisons: WebSocket open time includes connection negotiation, and some versions try HTTP/2 before falling back to HTTP/1.1. When Node exposes the transport events, the report lists each attempt and the time from the final transport being ready to the WebSocket opening.

For consecutive ticks, compare the room's elapsed-time gap with the arrival gap: a long server gap was already present when the snapshots were produced; a larger arrival gap measures additional delivery or client scheduling delay. This comparison needs no synchronized clocks. Skipped snapshot numbers are reported separately because the server can intentionally omit unchanged updates. `snapshotPayloadBytesPerSecond` covers snapshot text only, not feed messages, framing, or encryption. The reused HTTP timings are a Worker-only reference, not a matched WebSocket control; don't subtract them from room RTT or read ingress as the Durable Object's location.

### Useful Scripts

- `pnpm dev` — Start Vite + local Cloudflare Workers runtime
- `pnpm build` — Type-check and build client + worker
- `pnpm validate` — Run format check, lint, type-check, knip, and tests in parallel
- `pnpm deploy:check` — Build and dry-run `wrangler deploy` to verify deploy readiness
- `pnpm lint` — Run Oxlint (`pnpm lint:fix` to auto-fix)
- `pnpm fmt` — Format code with Oxfmt (`pnpm fmt:check` to check formatting)
- `pnpm typecheck` — Type-check client, node, and worker projects
- `pnpm knip` — Detect unused files, exports, and dependencies
- `pnpm test` — Run unit tests with Vitest (`pnpm test:watch` for watch mode)
- `pnpm cf-typegen` — Regenerate `worker-configuration.d.ts` after editing `wrangler.json`
- `pnpm deploy` — Deploy to Cloudflare Workers (`pnpm exec wrangler login` once first)

## Hosting & Cost

Designed to run at **$0/month** on the **Cloudflare Workers Free plan** using SQLite-backed Durable Objects (~28 active room-hours/day free; outbound WebSocket broadcasts are free and inbound messages are metered 20:1). See `AGENTS.md` for architecture details and cost guardrails.
