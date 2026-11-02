import type { AlertEvent } from "@/lib/alerts/store";
import { tr } from "@/lib/i18n";
import type { SoundClass } from "@/lib/types";
import { formatNodeId, parseTextPacket, type LoraTextPacket, type PathHop } from "./textPacket";

/**
 * Сеть Wi-Fi: приёмник на базе рейнджеров и ловушки, которые ретранслируют
 * друг друга (store-and-forward, не Wi-FiWAN). Здесь только чистые функции:
 * состояние сети, маршруты пакетов, дубли, демо-раскладка. Хук — в
 * src/hooks/useLoraNetwork.ts, карта — в src/components/lora.
 */

export interface LatLng {
  lat: number;
  lng: number;
}

/** Номер узла базы (приёмника): у ловушек номера 1..999. */
export const BASE_ID = 0;

/** Узел «на связи», если его слышали за последние 90 с (маяк — раз в 30 с). */
export const ONLINE_MS = 90_000;
/** Одинаковые (origin, seq) за это время — один и тот же пакет, пришедший разными путями. */
export const DEDUPE_MS = 120_000;
/** Сколько длится один переход пакета в анимации. */
export const HOP_MS = 800;
/** Неудачная прямая попытка видна на карте столько времени. */
const BLOCKED_SHOW_MS = 120_000;
/** Свежая тревога подсвечивает ловушку красным. */
export const ALERT_GLOW_MS = 60_000;

// ── Демо-раскладка ─────────────────────────────────────────────────────
// Ловушки без GPS (и все узлы, пока включён «QRG-001 вне зоны базы») стоят здесь:
// Иле-Алатауский национальный парк, ущелья южнее Алматы, поверх карты ареалов.
// База — кордон на севере парка; QRG-002 в ~5,6 км к юго-востоку (ретранслятор);
// QRG-001 ещё ~5,6 км дальше, в ~10,5 км от базы — вне её радиуса, но в
// радиусе QRG-002. Правится только этот блок.
export const DEMO_NETWORK = {
  base: { lat: 43.152, lng: 76.96 },
  nodes: {
    2: { lat: 43.1064, lng: 76.9892 },
    1: { lat: 43.0577, lng: 76.9713 },
  } as Record<number, LatLng>,
  /** Ловушка, которую демо-фильтр приёмника «уносит» от базы. */
  farNode: 1,
  /** Подпись в переключателе: «вне зоны базы (10 км)». */
  farKm: 10,
  /** Радиус связи встроенного Wi-Fi ESP32 (2,4 ГГц) на открытом месте — кольца на карте.
   *  В LoRa-версии (тег lora-v2.0) было 6 км. */
  rangeKm: 0.3,
  /** Ловушки, которых нет в списке, — по кругу этого радиуса вокруг базы. */
  otherKm: 3.5,
};

// ── Маршруты ───────────────────────────────────────────────────────────

/** Один переход: узел to услышал узел from с уровнем rssi (dBm). */
export interface RouteHop {
  from: number;
  to: number;
  rssi: number | null;
}

export type Route = RouteHop[];

/** Путь пакета от ловушки до базы: origin → ретрансляторы → база. */
export function routeOf(origin: number, path: PathHop[], lastRssi: number | null): Route {
  const hops: Route = [];
  let from = origin;
  for (const hop of path) {
    hops.push({ from, to: hop.nodeId, rssi: hop.rssi });
    from = hop.nodeId;
  }
  hops.push({ from, to: BASE_ID, rssi: lastRssi });
  return hops;
}

/** Узлы маршрута по порядку, база последней. */
export function routeNodes(route: Route): number[] {
  return route.length === 0 ? [] : [route[0].from, ...route.map((hop) => hop.to)];
}

export function nodeLabel(id: number): string {
  return id === BASE_ID ? tr("База") : formatNodeId(id);
}

/** «QRG-001 → QRG-002 → База». */
export function formatRoute(route: Route): string {
  return routeNodes(route).map(nodeLabel).join(" → ");
}

// ── Тревоги без дублей ─────────────────────────────────────────────────

/** Тревога для списка: первая принятая копия и все пути, которыми она дошла. */
export interface LoraAlert extends AlertEvent {
  routes: Route[];
}

/** Маршрут из сохранённого raw; старый пакет без пути — прямо до базы. */
export function alertRoute(alert: AlertEvent): Route {
  const packet = parseTextPacket(alert.raw);
  return routeOf(alert.nodeId, packet?.path ?? [], alert.rssi);
}

function timeOf(iso: string): number {
  const at = Date.parse(iso);
  return Number.isFinite(at) ? at : 0;
}

/**
 * Одна тревога может прийти дважды: напрямую и через ретранслятор. Копии с
 * тем же (origin, seq) в пределах windowMs от первой схлопываются в первую,
 * их маршруты дописываются к ней. Новые сверху.
 */
export function dedupeAlerts(alerts: AlertEvent[], windowMs = DEDUPE_MS): LoraAlert[] {
  const sorted = [...alerts].sort((a, b) => timeOf(a.receivedAt) - timeOf(b.receivedAt));
  const first = new Map<string, LoraAlert>();
  const kept: LoraAlert[] = [];
  for (const alert of sorted) {
    // Симуляция и настоящий приёмник друг друга не склеивают.
    const key = `${alert.simulated ? "sim:" : ""}${alert.nodeId}:${alert.seq}`;
    const route = alertRoute(alert);
    const earlier = first.get(key);
    if (earlier && timeOf(alert.receivedAt) - timeOf(earlier.receivedAt) <= windowMs) {
      earlier.routes.push(route);
      continue;
    }
    const entry: LoraAlert = { ...alert, routes: [route] };
    first.set(key, entry);
    kept.push(entry);
  }
  return kept.reverse();
}

// ── Состояние сети ─────────────────────────────────────────────────────

export interface NetNode {
  id: number;
  /** Когда база последний раз слышала этот узел (его пакет или пакет, который он ретранслировал). */
  lastSeen: number;
  battery: number | null;
  gps: LatLng | null;
  /** Путь последнего собственного пакета узла. */
  lastRoute: Route | null;
  /** Когда узел последний раз ретранслировал чужой пакет; 0 — ни разу. */
  lastRelayAt: number;
  relayed: number;
  lastAlert: { sound: SoundClass; confidence: number; at: number } | null;
}

export interface LinkStat {
  from: number;
  to: number;
  rssi: number | null;
  at: number;
}

/** Пакет, летящий по маршруту: для анимации на карте. */
export interface Flight {
  id: string;
  kind: "Q" | "B";
  sound: SoundClass | null;
  /** Узлы по порядку, последний — база. */
  hops: number[];
  startedAt: number;
  /** Прямая попытка, которую база не услышала: обрывается на последнем переходе. */
  blocked: boolean;
}

export interface BlockedAttempt {
  /** Узел, чей сигнал до базы не дошёл (последний на пути). */
  from: number;
  origin: number;
  at: number;
}

export interface NetworkState {
  nodes: Record<number, NetNode>;
  links: Record<string, LinkStat>;
  flights: Flight[];
  blocked: BlockedAttempt[];
  /** (origin:seq) → когда принят первый раз и сколько путей. */
  seen: Record<string, { at: number; routes: number }>;
  /** Последний пакет, принятый базой. */
  lastRx: number;
  /** Последний hello/alive приёмника. */
  receiverAt: number;
  /** Демо-фильтр приёмника: 0 — выключен, null — неизвестно. */
  farNode: number | null;
  /** Уникальные пакеты и лишние копии. */
  packets: number;
  duplicates: number;
}

export function emptyNetwork(): NetworkState {
  return {
    nodes: {},
    links: {},
    flights: [],
    blocked: [],
    seen: {},
    lastRx: 0,
    receiverAt: 0,
    farNode: null,
    packets: 0,
    duplicates: 0,
  };
}

function linkKey(from: number, to: number): string {
  return `${from}>${to}`;
}

function blankNode(id: number): NetNode {
  return { id, lastSeen: 0, battery: null, gps: null, lastRoute: null, lastRelayAt: 0, relayed: 0, lastAlert: null };
}

/** Принятый базой пакет (тревога или маяк). Дубль по (origin, seq) обновляет связи, но не счётчики. */
export function ingestPacket(
  state: NetworkState,
  packet: LoraTextPacket,
  rssi: number | null,
  at: number,
  flightId: string,
): { state: NetworkState; duplicate: boolean } {
  const key = `${packet.nodeId}:${packet.seq}`;
  const prior = state.seen[key];
  const duplicate = !!prior && at - prior.at <= DEDUPE_MS;
  const route = routeOf(packet.nodeId, packet.path, rssi);

  const nodes = { ...state.nodes };
  const origin = { ...(nodes[packet.nodeId] ?? blankNode(packet.nodeId)) };
  origin.lastSeen = at;
  if (packet.lat !== null && packet.lng !== null) origin.gps = { lat: packet.lat, lng: packet.lng };
  if (!duplicate) {
    origin.lastRoute = route;
    if (packet.kind === "B") origin.battery = packet.battery;
    else origin.lastAlert = { sound: packet.sound, confidence: packet.confidence, at };
  }
  nodes[packet.nodeId] = origin;

  for (const hop of packet.path) {
    const relay = { ...(nodes[hop.nodeId] ?? blankNode(hop.nodeId)) };
    relay.lastSeen = at;
    relay.lastRelayAt = at;
    relay.relayed += 1;
    nodes[hop.nodeId] = relay;
  }

  const links = { ...state.links };
  for (const hop of route) links[linkKey(hop.from, hop.to)] = { from: hop.from, to: hop.to, rssi: hop.rssi, at };

  return {
    duplicate,
    state: {
      ...state,
      nodes,
      links,
      flights: [
        ...state.flights,
        { id: flightId, kind: packet.kind, sound: packet.kind === "Q" ? packet.sound : null, hops: routeNodes(route), startedAt: at, blocked: false },
      ],
      seen: duplicate
        ? { ...state.seen, [key]: { ...prior, routes: prior.routes + 1 } }
        : { ...state.seen, [key]: { at, routes: 1 } },
      lastRx: at,
      packets: state.packets + (duplicate ? 0 : 1),
      duplicates: state.duplicates + (duplicate ? 1 : 0),
    },
  };
}

/**
 * Пакет, который приёмник физически услышал, но демо-фильтр отбросил: для сети
 * его как бы нет (узел не «на связи»), на карте — оборванная прямая попытка.
 */
export function ingestBlocked(state: NetworkState, packet: LoraTextPacket, at: number, flightId: string): NetworkState {
  const route = routeOf(packet.nodeId, packet.path, null);
  const from = route[route.length - 1].from;
  return {
    ...state,
    flights: [
      ...state.flights,
      { id: flightId, kind: packet.kind, sound: packet.kind === "Q" ? packet.sound : null, hops: routeNodes(route), startedAt: at, blocked: true },
    ],
    blocked: [...state.blocked.filter((item) => item.from !== from), { from, origin: packet.nodeId, at }],
  };
}

export function ingestReceiver(state: NetworkState, farNode: number | null, at: number): NetworkState {
  return { ...state, receiverAt: at, farNode: farNode ?? state.farNode };
}

/** Оборванная попытка летит медленнее: иначе её не успеть заметить. */
function hopMs(flight: Flight): number {
  return flight.blocked ? HOP_MS * 2 : HOP_MS;
}

/** Сколько длится полёт пакета целиком. */
export function flightDuration(flight: Flight): number {
  return Math.max(1, flight.hops.length - 1) * hopMs(flight);
}

/**
 * Убирает долетевшие пакеты, старые дубли, старые обрывы и связи, по которым
 * давно ничего не шло (как и узел, связь «жива» 90 с). Тот же объект, если убирать нечего.
 */
export function pruneNetwork(state: NetworkState, now: number): NetworkState {
  const flights = state.flights.filter((flight) => now - flight.startedAt < flightDuration(flight) + 400);
  const blocked = state.blocked.filter((item) => now - item.at < BLOCKED_SHOW_MS);
  const seenKeys = Object.keys(state.seen);
  const fresh = seenKeys.filter((key) => now - state.seen[key].at <= DEDUPE_MS);
  const linkKeys = Object.keys(state.links);
  const liveLinks = linkKeys.filter((key) => now - state.links[key].at < ONLINE_MS);
  if (
    flights.length === state.flights.length &&
    blocked.length === state.blocked.length &&
    fresh.length === seenKeys.length &&
    liveLinks.length === linkKeys.length
  ) {
    return state;
  }
  const seen: NetworkState["seen"] = {};
  for (const key of fresh) seen[key] = state.seen[key];
  const links: NetworkState["links"] = {};
  for (const key of liveLinks) links[key] = state.links[key];
  return { ...state, flights, blocked, seen, links };
}

// ── Что рисовать ───────────────────────────────────────────────────────

export type NodeRole = "base" | "relay" | "trap";

export interface NodeView {
  id: number;
  role: NodeRole;
  position: LatLng;
  online: boolean;
  /** 0 — ещё не слышали. */
  lastSeen: number;
  battery: number | null;
  lastRoute: Route | null;
  /** Свежая тревога (за последнюю минуту). */
  alert: { sound: SoundClass; confidence: number; at: number } | null;
  /** Позиция взята из GPS пакета, а не из демо-раскладки. */
  fromGps: boolean;
}

export interface LinkView {
  key: string;
  from: number;
  to: number;
  rssi: number | null;
  at: number;
}

export interface NetworkView {
  base: NodeView;
  /** Ловушки по номеру. */
  nodes: NodeView[];
  links: LinkView[];
  /** Узлы, чья прямая связь с базой оборвана (демо-фильтр или недавняя отброшенная попытка). */
  brokenTo: number[];
  /** Узлы, вокруг которых рисуется радиус связи: база и ретрансляторы. */
  rangeCenters: number[];
  hasData: boolean;
  demoLayout: boolean;
}

/** Демо-место узла: из списка или по кругу вокруг базы, чтобы новые не падали в одну точку. */
export function demoPosition(id: number): LatLng {
  if (id === BASE_ID) return DEMO_NETWORK.base;
  const known = DEMO_NETWORK.nodes[id];
  if (known) return known;
  const angle = ((id * 137.508) % 360) * (Math.PI / 180);
  const { base, otherKm } = DEMO_NETWORK;
  return {
    lat: base.lat + (otherKm / 111.2) * Math.cos(angle),
    lng: base.lng + (otherKm / (111.32 * Math.cos((base.lat * Math.PI) / 180))) * Math.sin(angle),
  };
}

/**
 * Пока включён демо-фильтр (farNode), все узлы стоят по демо-раскладке: на
 * выставочном столе GPS у ловушек в метре друг от друга, и история «10 км» с
 * настоящими координатами не видна. Иначе — GPS, если он есть.
 */
export function networkView(state: NetworkState, now: number, receiverConnected: boolean): NetworkView {
  const demoLayout = (state.farNode ?? 0) > 0;
  const nodes: NodeView[] = Object.values(state.nodes)
    .sort((a, b) => a.id - b.id)
    .map((node) => {
      const useGps = !demoLayout && node.gps !== null;
      return {
        id: node.id,
        role: node.lastRelayAt > 0 ? "relay" : "trap",
        position: useGps && node.gps ? node.gps : demoPosition(node.id),
        online: node.lastSeen > 0 && now - node.lastSeen < ONLINE_MS,
        lastSeen: node.lastSeen,
        battery: node.battery,
        lastRoute: node.lastRoute,
        alert: node.lastAlert && now - node.lastAlert.at < ALERT_GLOW_MS ? node.lastAlert : null,
        fromGps: useGps,
      };
    });

  const lastBase = Math.max(state.lastRx, state.receiverAt);
  const base: NodeView = {
    id: BASE_ID,
    role: "base",
    position: DEMO_NETWORK.base,
    online: receiverConnected || (lastBase > 0 && now - lastBase < ONLINE_MS),
    lastSeen: lastBase,
    battery: null,
    lastRoute: null,
    alert: null,
    fromGps: false,
  };

  // Обрыв держится, пока база не услышала узел напрямую позже отброшенной попытки.
  const brokenTo = new Set(
    state.blocked
      .filter((item) => now - item.at < BLOCKED_SHOW_MS && !((state.links[linkKey(item.from, BASE_ID)]?.at ?? 0) > item.at))
      .map((item) => item.from),
  );
  if (receiverConnected && state.farNode && state.nodes[state.farNode]) brokenTo.add(state.farNode);

  return {
    base,
    nodes,
    // Прямая связь с базой под красным обрывом не рисуется: иначе сплошная линия
    // и её «-60 dBm» легли бы поверх «нет связи».
    links: Object.entries(state.links)
      .filter(([, link]) => !(link.to === BASE_ID && brokenTo.has(link.from)))
      .map(([key, link]) => ({ key, ...link })),
    brokenTo: [...brokenTo],
    rangeCenters: [BASE_ID, ...nodes.filter((node) => node.role === "relay").map((node) => node.id)],
    hasData: nodes.length > 0 || state.flights.length > 0,
    demoLayout,
  };
}

/** Где сейчас пакет: точка на текущем переходе; null — долетел (или оборвался). */
export function flightPosition(
  flight: Flight,
  now: number,
  positionOf: (id: number) => LatLng,
): { point: LatLng; hop: number; fading: boolean } | null {
  const elapsed = now - flight.startedAt;
  if (elapsed < 0 || flight.hops.length < 2) return null;
  const step = hopMs(flight);
  const hop = Math.floor(elapsed / step);
  if (hop >= flight.hops.length - 1) return null;
  let t = (elapsed - hop * step) / step;
  // Плавный разгон и торможение на каждом переходе.
  t = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
  const last = hop === flight.hops.length - 2;
  // Оборванная попытка доходит до разрыва на полпути к базе и гаснет там.
  if (flight.blocked && last) t *= 0.44;
  const a = positionOf(flight.hops[hop]);
  const b = positionOf(flight.hops[hop + 1]);
  return {
    point: { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t },
    hop,
    fading: flight.blocked && last,
  };
}

/** Кольцо радиуса km вокруг точки, для слоя «зона связи». */
export function circleRing(center: LatLng, km: number, steps = 72): [number, number][] {
  const latKm = 111.2;
  const lngKm = 111.32 * Math.cos((center.lat * Math.PI) / 180);
  const ring: [number, number][] = [];
  for (let i = 0; i <= steps; i += 1) {
    const angle = (i / steps) * 2 * Math.PI;
    ring.push([center.lng + (km / lngKm) * Math.sin(angle), center.lat + (km / latKm) * Math.cos(angle)]);
  }
  return ring;
}
