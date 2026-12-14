import { randomInt, randomUUID } from "node:crypto";
import { subscribe, unsubscribe } from "node:diagnostics_channel";
import * as http from "node:http";
import * as https from "node:https";
import { monitorEventLoopDelay, performance } from "node:perf_hooks";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";

const timeoutMs = 8000;
const lobbyPings = 8;
const pingIntervalMs = 250;
const targetTick = 60;
const round = (ms) => Math.round(ms * 100) / 100;

function request(url, agent) {
  const start = performance.now();
  return new Promise((resolve, reject) => {
    let tcpConnectMs = null;
    let tlsReadyMs = null;
    const transport = url.protocol === "https:" ? https : http;
    const req = transport.get(url, { agent, signal: AbortSignal.timeout(timeoutMs) }, (res) => {
      const headersMs = performance.now() - start;
      res.setEncoding("utf8");
      let body = "";
      res.on("data", (chunk) => (body += chunk));
      res.once("error", reject);
      res.once("end", () => {
        if (res.statusCode !== 200) {
          reject(new Error(`${url.pathname} returned HTTP ${res.statusCode}`));
          return;
        }
        resolve({
          headersMs: round(headersMs),
          tcpConnectMs,
          tlsReadyMs,
          reusedConnection: req.reusedSocket,
          remoteAddress: req.socket.remoteAddress,
          cfRay: res.headers["cf-ray"] ?? null,
          body,
        });
      });
    });
    req.once("socket", (socket) => {
      if (!socket.connecting) return;
      socket.once("connect", () => (tcpConnectMs = round(performance.now() - start)));
      if (url.protocol === "https:") {
        socket.once("secureConnect", () => (tlsReadyMs = round(performance.now() - start)));
      }
    });
    req.once("error", reject);
  });
}

function connectRoom(origin, roomCode, playerId) {
  const url = new URL(`/parties/game-room/${roomCode}?_pk=${playerId}&snapshot=3&feed=1`, origin);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  const connectedAt = performance.now();
  const transports = [];
  let openMs = null;
  const recordTransport = ({ connectParams, socket }) => {
    if (openMs !== null || connectParams.hostname !== url.hostname) return;
    transports.push({
      readyMs: round(performance.now() - connectedAt),
      alpn: socket.alpnProtocol || null,
      remoteAddress: socket.remoteAddress,
    });
  };
  let cfRay = null;
  const recordUpgrade = ({ request, response }) => {
    if (
      request.path?.split("?")[0] !== url.pathname ||
      response.statusCode !== 101 ||
      !Array.isArray(response.headers)
    ) {
      return;
    }
    const headers = response.headers.map(String);
    const index = headers.findIndex((value, i) => i % 2 === 0 && value.toLowerCase() === "cf-ray");
    if (index >= 0) cfRay = headers[index + 1];
  };
  subscribe("undici:client:connected", recordTransport);
  subscribe("undici:request:headers", recordUpgrade);
  const socket = new WebSocket(url);
  let failure;
  let wake;
  const inbox = [];
  socket.addEventListener("open", () => (openMs = performance.now() - connectedAt));
  socket.addEventListener("message", (event) => {
    const receivedAt = performance.now();
    const text = String(event.data);
    try {
      const message = JSON.parse(text);
      if (message.type === "error") throw new Error(message.message);
      if (inbox.length >= 512) throw new Error("Too many unconsumed room messages");
      inbox.push({ message, receivedAt, bytes: Buffer.byteLength(text) });
    } catch (error) {
      failure = error;
    }
    wake?.();
  });
  socket.addEventListener("error", (event) => {
    failure ??= new Error(event.message || "Room WebSocket failed");
    wake?.();
  });
  const closed = new Promise((resolve) => {
    socket.addEventListener(
      "close",
      (event) => {
        failure ??= new Error(`Room WebSocket closed (${event.code}) ${event.reason}`.trim());
        wake?.();
        resolve(true);
      },
      { once: true },
    );
  });

  return {
    connectedAt,
    get openMs() {
      return openMs === null ? null : round(openMs);
    },
    get cfRay() {
      return cfRay;
    },
    transports,
    send(message) {
      const sentAt = performance.now();
      socket.send(JSON.stringify(message));
      return sentAt;
    },
    async next(label, matches, deadline = performance.now() + timeoutMs) {
      const waitForMessage = async () => {
        if (failure) throw failure;
        while (inbox.length > 0) {
          const sample = inbox.shift();
          if (matches(sample.message)) return sample;
        }
        const remaining = deadline - performance.now();
        if (remaining <= 0) throw new Error(`Timed out waiting for ${label}`);
        await new Promise((resolve) => {
          const timer = setTimeout(resolve, remaining);
          wake = () => {
            clearTimeout(timer);
            resolve();
          };
        });
        wake = undefined;
        return waitForMessage();
      };
      return waitForMessage();
    },
    async close() {
      unsubscribe("undici:client:connected", recordTransport);
      unsubscribe("undici:request:headers", recordUpgrade);
      socket.close(1000);
      return Promise.race([closed, sleep(2000, false, { ref: false })]);
    },
  };
}

const isState = (message) => message.type === "room_state";

async function repeatSequentially(count, action, index = 0) {
  if (index >= count) return;
  await action(index);
  return repeatSequentially(count, action, index + 1);
}

function isTerminalSnapshot(message) {
  return (
    (message.type === "match_feed" &&
      message.entries.some((entry) => entry.type === "game_over")) ||
    (isState(message) && !message.started)
  );
}

function recordPlayerMovement(
  message,
  delta,
  result,
  receivedAt,
  moveAt,
  spawnX,
  x,
  players,
  playerId,
) {
  const player = delta ? undefined : message.players[0];
  if (!delta && (message.players.length !== 1 || player?.id !== playerId)) {
    throw new Error("Benchmark match is no longer solo");
  }
  const playerX = delta
    ? message.p?.find(([index]) => index === 0)?.[1]
    : player?.respawnVersion === players[0].respawnVersion
      ? player.position?.x
      : undefined;
  if (
    result.moveToAuthoritativeMs === null &&
    playerX !== undefined &&
    (playerX - spawnX) * x >= 0.1
  ) {
    result.moveToAuthoritativeMs = round(receivedAt - moveAt);
  }
}

function recordSnapshot(sample, result, live, moveAt, spawnX, x, players, playerId, lastTick) {
  const { message, receivedAt, bytes } = sample;
  if (isTerminalSnapshot(message)) return { lastTick, stop: true };
  if (message.type === "match_feed") return { lastTick, stop: false };
  const delta = message.type === "d";
  const tick = delta ? message.n : message.matchTick;
  const serverMs = delta ? message.t : message.matchElapsedMs;
  if (!Number.isInteger(tick) || !Number.isInteger(serverMs)) {
    throw new Error("Match snapshot does not contain server timing");
  }
  if (tick <= lastTick) return { lastTick, stop: false };
  lastTick = tick;
  result.snapshots.push({
    tick,
    serverMs,
    arrivalMs: round(receivedAt - live.receivedAt),
    bytes,
    type: message.type,
  });
  recordPlayerMovement(message, delta, result, receivedAt, moveAt, spawnX, x, players, playerId);
  return { lastTick, stop: false };
}

async function collectSnapshots(room, result, live, moveAt, spawnX, x, players, playerId) {
  const deadline = moveAt + timeoutMs;
  const readNextSnapshot = async (lastTick = 0) => {
    if (lastTick >= targetTick) return lastTick;
    const sample = await room.next(
      "match snapshot",
      (message) => isState(message) || message.type === "d" || message.type === "match_feed",
      deadline,
    );
    const next = recordSnapshot(
      sample,
      result,
      live,
      moveAt,
      spawnX,
      x,
      players,
      playerId,
      lastTick,
    );
    if (next.stop) return lastTick;
    return readNextSnapshot(next.lastTick);
  };
  return readNextSnapshot();
}

async function trial(origin, agent) {
  const roomCode = Array.from({ length: 6 }, () => String.fromCharCode(65 + randomInt(26))).join(
    "",
  );
  const playerId = randomUUID();
  const room = connectRoom(origin, roomCode, playerId);
  const result = {
    roomCode,
    lobbyPings: [],
    moveToAuthoritativeMs: null,
    snapshots: [],
    outcome: "failed",
  };
  try {
    const lobby = await room.next("initial lobby state", isState);
    result.lobbyStateMs = round(lobby.receivedAt - room.connectedAt);
    if (lobby.message.started || lobby.message.players.length !== 1) {
      throw new Error("Benchmark room is not empty");
    }
    if (lobby.message.players[0].id !== playerId) throw new Error("Unexpected room player ID");
    const workerUrl = new URL("/api/", origin);
    const probeWorker = async () => {
      const { body, ...sample } = await request(workerUrl, agent);
      if (JSON.parse(body).name !== "Cloudflare") throw new Error("Unexpected Worker response");
      return sample;
    };
    result.workerWarmup = await probeWorker();
    await repeatSequentially(lobbyPings, async () => {
      const sent = room.send({ type: "ping" });
      const [pong, worker] = await Promise.all([
        room.next("lobby pong", (message) => message.type === "pong"),
        probeWorker(),
        sleep(pingIntervalMs),
      ]);
      if (pong.message.connections !== 1) throw new Error("Benchmark room is no longer solo");
      result.lobbyPings.push({ roomRttMs: round(pong.receivedAt - sent), worker });
    });

    room.send({ type: "toggle_ready" });
    await room.next("ready state", (message) => isState(message) && message.players[0]?.ready);
    const startAt = room.send({ type: "start" });
    const prepared = await room.next(
      "prepared arena",
      (message) => isState(message) && message.arenaStartId !== undefined,
    );
    result.startToPrepareMs = round(prepared.receivedAt - startAt);
    const { players, arenaStartId } = prepared.message;
    if (players.length !== 1 || players[0].id !== playerId || !players[0].position) {
      throw new Error("Benchmark match did not start solo");
    }
    const { x: spawnX } = players[0].position;
    const readyAt = room.send({ type: "arena_ready", startId: arenaStartId });
    const live = await room.next("live match", (message) => message.type === "match_live");
    result.ackToLiveMs = round(live.receivedAt - readyAt);
    const x = spawnX < 320 ? 1 : -1;
    const moveAt = room.send({ type: "move", x, y: 0 });
    const lastTick = await collectSnapshots(
      room,
      result,
      live,
      moveAt,
      spawnX,
      x,
      players,
      playerId,
    );
    result.outcome = lastTick < targetTick ? "game_over" : "completed";
    if (result.moveToAuthoritativeMs === null) result.error = "No authoritative movement observed";
  } catch (error) {
    result.error = error.message;
  } finally {
    result.websocketOpenMs = room.openMs;
    result.websocketCfRay = room.cfRay;
    result.websocketTransports = room.transports;
    if (room.openMs !== null && room.transports.length > 0) {
      result.websocketOpenAfterTransportMs = round(room.openMs - room.transports.at(-1).readyMs);
    }
    result.closed = await room.close();
  }
  return result;
}

function distribution(values) {
  if (!values.length) return { count: 0 };
  const sorted = values.slice().sort((a, b) => a - b);
  const percentile = (q) => sorted[Math.ceil(sorted.length * q) - 1];
  return { count: sorted.length, p50: percentile(0.5), p95: percentile(0.95), max: sorted.at(-1) };
}

function summarize(results) {
  const gaps = [];
  const bytesPerSecond = [];
  let unobservedTicks = 0;
  for (const { roomCode, snapshots } of results) {
    if (!snapshots.length) continue;
    unobservedTicks += snapshots[0].tick - 1;
    const spanMs = snapshots.at(-1).serverMs - snapshots[0].serverMs;
    const payloadBytes = snapshots.slice(1).reduce((sum, snapshot) => sum + snapshot.bytes, 0);
    if (spanMs > 0) bytesPerSecond.push(round((payloadBytes * 1000) / spanMs));
    for (let index = 1; index < snapshots.length; index++) {
      const first = snapshots[index - 1];
      const next = snapshots[index];
      const steps = next.tick - first.tick;
      const serverMs = next.serverMs - first.serverMs;
      const arrivalMs = round(next.arrivalMs - first.arrivalMs);
      unobservedTicks += steps - 1;
      gaps.push({
        roomCode,
        fromTick: first.tick,
        toTick: next.tick,
        steps,
        serverMs,
        arrivalMs,
        addedDeliveryMs: round(arrivalMs - serverMs),
      });
    }
  }
  const consecutive = gaps.filter((gap) => gap.steps === 1);
  const longest = (values, key) =>
    values.reduce((best, gap) => (!best || gap[key] > best[key] ? gap : best), null);
  const pings = results.flatMap((result) => result.lobbyPings);
  const timing = (field) =>
    distribution(results.map((result) => result[field]).filter(Number.isFinite));
  return {
    completedMatches: results.filter((result) => result.outcome === "completed").length,
    websocketOpenMs: timing("websocketOpenMs"),
    websocketOpenAfterTransportMs: timing("websocketOpenAfterTransportMs"),
    lobbyStateMs: timing("lobbyStateMs"),
    roomLobbyRttMs: distribution(pings.map((ping) => ping.roomRttMs)),
    reusedWorkerHttpHeadersMs: distribution(
      pings.filter((ping) => ping.worker.reusedConnection).map((ping) => ping.worker.headersMs),
    ),
    startToPrepareMs: timing("startToPrepareMs"),
    ackToLiveMs: timing("ackToLiveMs"),
    moveToAuthoritativeMs: timing("moveToAuthoritativeMs"),
    consecutiveServerGapMs: distribution(consecutive.map((gap) => gap.serverMs)),
    consecutiveArrivalGapMs: distribution(consecutive.map((gap) => gap.arrivalMs)),
    addedDeliveryGapMs: distribution(consecutive.map((gap) => gap.addedDeliveryMs)),
    snapshotPayloadBytesPerSecond: distribution(bytesPerSecond),
    unobservedTicks,
    longestArrivalGap: longest(gaps, "arrivalMs"),
    longestConsecutiveServerGap: longest(consecutive, "serverMs"),
    longestAddedDeliveryGap: longest(consecutive, "addedDeliveryMs"),
  };
}

async function main() {
  const { values } = parseArgs({
    options: { url: { type: "string" }, trials: { type: "string", default: "5" } },
  });
  if (
    !values.url ||
    !/^(?:[1-9]|1[0-9]|20)$/.test(values.trials) ||
    !/^https?:\/\//.test(values.url)
  ) {
    throw new Error("Usage: pnpm bench:network --url <http(s)://game-origin> [--trials 1-20]");
  }
  const origin = new URL(values.url);
  if (
    origin.username ||
    origin.password ||
    origin.pathname !== "/" ||
    origin.search ||
    origin.hash
  ) {
    throw new Error("--url must be an origin with no credentials, path, query, or fragment");
  }
  const count = Number(values.trials);
  const agent = new (origin.protocol === "https:" ? https : http).Agent({
    keepAlive: true,
    maxSockets: 1,
  });
  const loopDelay = monitorEventLoopDelay({ resolution: 10 });
  const startedAt = new Date().toISOString();
  const results = [];
  loopDelay.enable();
  try {
    const { body, ...pageRequest } = await request(origin, agent);
    const clientBuild = body.match(/\/assets\/index-[\w-]+\.js/)?.[0] ?? null;
    await repeatSequentially(count, async () => {
      results.push(await trial(origin, agent));
    });
    const report = {
      startedAt,
      origin: origin.origin,
      clientBuild,
      nodeVersion: process.version,
      probe: { count, lobbyPings, pingIntervalMs, targetTick, timeoutMs, snapshotVersion: 3 },
      pageRequest,
      localEventLoopDelayMs: {
        resolutionMs: 10,
        p99: round(loopDelay.percentile(99) / 1e6),
        max: round(loopDelay.max / 1e6),
      },
      summary: summarize(results),
      trials: results,
    };
    const failed = results.some((result) => result.error || !result.closed);
    await new Promise((resolve, reject) =>
      process.stdout.write(`${JSON.stringify(report, null, 2)}\n`, (error) =>
        error ? reject(error) : resolve(),
      ),
    );
    return failed ? 1 : 0;
  } finally {
    loopDelay.disable();
    agent.destroy();
  }
}

try {
  process.exit(await main());
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
