"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  handleSerialLine,
  type ReceiverStatus,
  type SerialAlert,
  type SerialBeacon,
  type SerialBlocked,
  type SerialOptions,
} from "@/lib/audio/serialSensor";
import {
  emptyNetwork,
  ingestBlocked,
  ingestPacket,
  ingestReceiver,
  networkView,
  pruneNetwork,
  type LatLng,
  type NetworkState,
  type NetworkView,
} from "@/lib/lora/network";
import { simulationScript } from "@/lib/lora/simulation";

/** Приёмник шлёт alive раз в 5 с: молчит дольше — считаем, что его нет. */
const RECEIVER_LIVE_MS = 12_000;

/** Обработчики строк приёмника — те же, что useBoards отдаёт порту. */
export type LoraSerialHandlers = Required<Pick<SerialOptions, "onAlert" | "onBeacon" | "onBlocked" | "onReceiver">>;

export interface LoraNetwork {
  state: NetworkState;
  view: NetworkView;
  /** Часы сети: тикают раз в секунду, пока в сети что-то есть. */
  now: number;
  /** Приёмник присылал hello/alive за последние секунды. */
  receiverLive: boolean;
  handlers: LoraSerialHandlers;
  /** Проиграть сценарий без железа через те же обработчики. */
  simulate: () => void;
  simulating: boolean;
  /** Сайт отправил приёмнику farNode; приёмник подтвердит своим hello. */
  noteFarNode: (farNode: number) => void;
  positionOf: (nodeId: number) => LatLng | null;
}

let flightCounter = 0;
const nextFlightId = () => `flight-${++flightCounter}`;

/**
 * Состояние сети Wi-Fi: кто на связи, какими путями идут пакеты, что сейчас
 * летит по карте. onAlert вызывается для каждой принятой тревоги (и для копий:
 * список тревог сам склеивает дубли и запоминает их маршруты).
 */
export function useLoraNetwork({ onAlert }: { onAlert?: (alert: SerialAlert) => void } = {}): LoraNetwork {
  const [state, setState] = useState<NetworkState>(emptyNetwork);
  const [now, setNow] = useState(() => Date.now());
  const [simulating, setSimulating] = useState(false);
  const onAlertRef = useRef(onAlert);
  onAlertRef.current = onAlert;

  const handlers = useMemo<LoraSerialHandlers>(
    () => ({
      onAlert: (alert: SerialAlert) => {
        const at = Date.now();
        const id = nextFlightId();
        setState((current) => ingestPacket(current, alert.packet, alert.rssi, at, id).state);
        onAlertRef.current?.(alert);
      },
      onBeacon: (beacon: SerialBeacon) => {
        const at = Date.now();
        const id = nextFlightId();
        setState((current) => ingestPacket(current, beacon.packet, beacon.rssi, at, id).state);
      },
      onBlocked: (blocked: SerialBlocked) => {
        const at = Date.now();
        const id = nextFlightId();
        setState((current) => ingestBlocked(current, blocked.packet, at, id));
      },
      onReceiver: (status: ReceiverStatus) => {
        const at = Date.now();
        setState((current) => ingestReceiver(current, status.farNode, at));
      },
    }),
    [],
  );

  const busy = state.flights.length > 0 || state.blocked.length > 0 || Object.keys(state.nodes).length > 0 || state.receiverAt > 0;

  // Раз в секунду: «на связи» гаснет само, долетевшие пакеты убираются.
  useEffect(() => {
    if (!busy) return;
    const timer = window.setInterval(() => {
      const at = Date.now();
      setNow(at);
      setState((current) => pruneNetwork(current, at));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [busy]);

  // Сценарий: строки приёмника по расписанию, через тот же разбор, что и порт.
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach((timer) => window.clearTimeout(timer)), []);
  const simulate = useCallback(() => {
    timers.current.forEach((timer) => window.clearTimeout(timer));
    // Тот же разбор и те же обработчики; тревога лишь помечена как симуляция,
    // чтобы список не выдал её за настоящую, а тепловая карта не посчитала.
    const options: SerialOptions = {
      onFrame: () => {},
      ...handlers,
      onAlert: (alert) => handlers.onAlert({ ...alert, simulated: true }),
    };
    const steps = simulationScript();
    setSimulating(true);
    setNow(Date.now());
    timers.current = steps.map((step) => window.setTimeout(() => handleSerialLine(step.line, options), step.atMs));
    const end = steps[steps.length - 1].atMs + 2000;
    timers.current.push(window.setTimeout(() => setSimulating(false), end));
  }, [handlers]);

  const noteFarNode = useCallback((farNode: number) => {
    setState((current) => ({ ...current, farNode }));
  }, []);

  const receiverLive = state.receiverAt > 0 && now - state.receiverAt < RECEIVER_LIVE_MS;
  const view = useMemo(() => networkView(state, now, receiverLive), [state, now, receiverLive]);

  const positionOf = useCallback(
    (nodeId: number): LatLng | null => {
      if (nodeId === view.base.id) return view.base.position;
      return view.nodes.find((node) => node.id === nodeId)?.position ?? null;
    },
    [view],
  );

  return useMemo(
    () => ({ state, view, now, receiverLive, handlers, simulate, simulating, noteFarNode, positionOf }),
    [state, view, now, receiverLive, handlers, simulate, simulating, noteFarNode, positionOf],
  );
}
