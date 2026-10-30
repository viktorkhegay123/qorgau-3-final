"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MapLayerMouseEvent, MapRef } from "react-map-gl/maplibre";

import { CameraPanel } from "@/components/CameraPanel";
import { DeviceForm, type DeviceFormValues } from "@/components/DeviceForm";
import { DeviceList } from "@/components/DeviceList";
import { DeviceMap, type LatLng } from "@/components/DeviceMap";
import { DevicePanel } from "@/components/DevicePanel";
import { LoraAlertsPanel } from "@/components/LoraAlertsPanel";
import { LoraNetworkPanel } from "@/components/LoraNetworkPanel";
import { LoraNetworkLayer } from "@/components/lora/LoraNetworkLayer";
import { Header, type ConnectionState } from "@/components/Header";
import { SegmentedControl } from "@/components/SegmentedControl";
import { SensorPanel } from "@/components/SensorPanel";
import { StatsBar } from "@/components/StatsBar";
import { useDebugMode } from "@/context/DebugModeContext";
import { useDocumentTitle, useLang } from "@/context/LanguageContext";
import { useBoards, type Board, type BoardsResult } from "@/hooks/useBoards";
import { useDeviceStore } from "@/hooks/useDeviceStore";
import { useDevices } from "@/hooks/useDevices";
import { useLoraAlerts } from "@/hooks/useLoraAlerts";
import { useLoraNetwork } from "@/hooks/useLoraNetwork";
import { useNow } from "@/hooks/useNow";
import { useReadings } from "@/hooks/useReadings";
import { useWildlifeLayers } from "@/hooks/useWildlifeLayers";
import { WildlifeControls, WildlifeLegend } from "@/components/wildlife/WildlifeControls";
import { OVERLAP_FILL_ID, WildlifeMapLayers, habitatFillId } from "@/components/wildlife/WildlifeMapLayers";
import {
  PARK_CENTER,
  displayDeviceName,
  isLegacyFakeDevice,
  clearCameraDeviceId,
  loadCameraDeviceId,
  nextCameraDeviceId,
  normaliseId,
  saveCameraDeviceId,
} from "@/lib/devices/store";
import { devicesToPlaceHere, distanceMeters } from "@/lib/geo";
import { manualGpsPosition, mayAutoPlaceFromCached, type GpsPlacementSource } from "@/lib/gps";
import { tr } from "@/lib/i18n";
import { DEMO_NETWORK, demoPosition, type LoraAlert, type NodeView } from "@/lib/lora/network";
import { plural } from "@/lib/time";
import type { Device, DeviceFilter } from "@/lib/types";

/** Soft glass notice shown over the map, gone by itself after a moment. */
function MapNotice({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    // The centring transform sits on the wrapper: the fade-up animation owns
    // `transform` on the card and would cancel it.
    <div className="absolute inset-x-4 top-16 z-10 md:left-1/2 md:right-auto md:top-4 md:w-[420px] md:-translate-x-1/2">
      <div className="glass animate-fade-up rounded-2xl px-5 py-4 shadow-lifted">
        <p className="text-[15px] font-medium">{title}</p>
        <p className="mt-1 text-[13px] leading-relaxed text-muted">{children}</p>
      </div>
    </div>
  );
}

interface Notice {
  title: string;
  text: string;
}

interface FormState {
  mode: "add" | "edit";
  initial: DeviceFormValues;
}

const NOTICE_MS = 7000;

/** Below this the marker stays put; typical GPS jitter is 2–5 m. */
const GPS_MOVE_METERS = 8;

export function MonitorView() {
  const { t } = useLang();
  const { debug, setDebug } = useDebugMode();
  useDocumentTitle("Qorgau — акустический мониторинг");
  // Everything lives in this page: the roster in localStorage, the readings in
  // memory, the classifier in the bundle. The site is static files, so it
  // opens from a URL with nothing installed — and nothing is faked to get there.
  const store = useDeviceStore();
  const { readings, summaries, publish, publishVision, forget, sensitivity, setSensitivity } = useReadings();
  const devices = useDevices(store.records, readings, summaries);
  const now = useNow();
  const lora = useLoraAlerts();
  // Сеть LoRa получает строки приёмника первой и передаёт тревоги в список.
  const network = useLoraNetwork({ onAlert: lora.addLocal });
  const mapRef = useRef<MapRef | null>(null);
  // Тревоги «Симуляции» видны только в списке: на карте событий и в тепловой карте их нет.
  const realLoraAlerts = useMemo(() => lora.alerts.filter((alert) => !alert.simulated), [lora.alerts]);
  const wildlife = useWildlifeLayers(realLoraAlerts, mapRef);
  const wildlifeLayerIds = useMemo(
    () => [OVERLAP_FILL_ID, ...(wildlife.catalog?.species ?? []).map((species) => habitatFillId(species.id))],
    [wildlife.catalog],
  );
  const { setPopup: setWildlifePopup } = wildlife;
  const onWildlifeClick = useCallback(
    (event: MapLayerMouseEvent) => {
      const features = event.features ?? [];
      const overlap = features.find((feature) => feature.layer.id === OVERLAP_FILL_ID);
      const species = [
        ...new Set(features.flatMap((feature) => (feature.layer.id === OVERLAP_FILL_ID ? [] : [String(feature.properties?.species)]))),
      ];
      const at = { lng: event.lngLat.lng, lat: event.lngLat.lat };
      if (overlap) {
        setWildlifePopup({
          ...at,
          kind: "overlap",
          species: String(overlap.properties?.species ?? "").split(",").filter(Boolean),
          weight: Number(overlap.properties?.weight),
        });
      } else if (species.length > 0) {
        setWildlifePopup({ ...at, kind: "habitat", species });
      } else {
        setWildlifePopup(null);
      }
    },
    [setWildlifePopup],
  );

  const [filter, setFilter] = useState<DeviceFilter>("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [listOpen, setListOpen] = useState(false);
  const [sensorDeviceId, setSensorDeviceId] = useState("");
  const [micOn, setMicOn] = useState(false);
  const [cameraOn, setCameraOn] = useState(false);
  // The device the laptop camera reports as, remembered across reloads.
  const [cameraStoredId, setCameraStoredId] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);

  const [form, setForm] = useState<FormState | null>(null);
  const [picking, setPicking] = useState(false);
  const [draft, setDraft] = useState<LatLng | null>(null);

  useEffect(() => setCameraStoredId(loadCameraDeviceId()), []);
  const cameraDeviceId = useMemo(
    () => (cameraStoredId && store.records.some((record) => record.id === cameraStoredId) ? cameraStoredId : null),
    [store.records, cameraStoredId],
  );
  const cameraIdRef = useRef<string | null>(null);
  cameraIdRef.current = cameraDeviceId;

  // Name and spot of a device at the moment its camera snapshot is taken.
  const recordsRef = useRef(store.records);
  recordsRef.current = store.records;
  const describeDevice = useCallback((id: string) => {
    const record = recordsRef.current.find((item) => item.id === id);
    return record ? { name: record.name, lat: record.lat, lng: record.lng } : null;
  }, []);

  // The camera's device was deleted (or everything was cleared): forget its id,
  // so the next "turn camera on" makes a fresh one instead of a dangling link.
  useEffect(() => {
    if (!store.hydrated || !cameraStoredId || cameraDeviceId) return;
    clearCameraDeviceId();
    setCameraStoredId(null);
  }, [store.hydrated, cameraStoredId, cameraDeviceId]);

  // The laptop's own sound needs a device to report as; keep the choice valid
  // as the roster changes, and pick the first one until the user chooses.
  // Never the camera's device: sound and picture would overwrite each other.
  useEffect(() => {
    if (store.records.some((record) => record.id === sensorDeviceId && record.id !== cameraDeviceId)) return;
    setSensorDeviceId(store.records.find((record) => record.id !== cameraDeviceId)?.id ?? "");
  }, [store.records, sensorDeviceId, cameraDeviceId]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // Where the laptop is (the browser's geolocation), once it has answered.
  const hereRef = useRef<LatLng | null>(null);
  const [here, setHere] = useState<(LatLng & { accuracy: number }) | null>(null);

  // Ask once per visit: the laptop's own devices (camera, microphone) and any
  // device still on the default spot belong where the laptop is, not in the park.
  useEffect(() => {
    if (typeof navigator === "undefined" || !navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const point = { lat: position.coords.latitude, lng: position.coords.longitude };
        hereRef.current = point;
        setHere({ ...point, accuracy: Math.round(position.coords.accuracy) });
      },
      (err) => {
        console.warn("[QORGAU] geolocation failed:", err.code, err.message);
        setNotice(
          err.code === err.PERMISSION_DENIED
            ? {
                title: tr("Геопозиция не разрешена"),
                text: tr("Разрешите сайту доступ к местоположению в адресной строке и обновите страницу — метки встанут туда, где вы находитесь."),
              }
            : {
                title: tr("Не удалось определить местоположение"),
                text: tr("Браузер не смог узнать, где вы: {msg}", { msg: err.message || String(err.code) }),
              },
        );
      },
      { enableHighAccuracy: true, timeout: 20_000, maximumAge: 5 * 60_000 },
    );
  }, []);

  // Where a new device lands before the user places it: where the laptop is,
  // or the middle of the view until the browser has said.
  const viewCenter = useCallback((): LatLng => {
    if (hereRef.current) return hereRef.current;
    const center = mapRef.current?.getCenter();
    return center ? { lat: center.lat, lng: center.lng } : PARK_CENTER;
  }, []);

  const flyTo = useCallback((point: LatLng, zoom?: number) => {
    const map = mapRef.current;
    if (!map) return;
    map.flyTo({
      center: [point.lng, point.lat],
      zoom: zoom ?? Math.max(13.5, map.getZoom()),
      duration: 1400,
      essential: true,
    });
  }, []);

  // The browser said where the laptop is: move its devices there and look at it.
  const placedRef = useRef(false);
  useEffect(() => {
    if (!here || !store.hydrated || placedRef.current) return;
    placedRef.current = true;
    const ids = devicesToPlaceHere(store.records, here, loadCameraDeviceId(), PARK_CENTER);
    for (const id of ids) store.update(id, { lat: here.lat, lng: here.lng });
    flyTo(here, 15);
    if (ids.length > 0) {
      setNotice({
        title: tr("Метки на вашем месте"),
        text: tr("Устройства ноутбука перенесены туда, где вы находитесь (точность ±{m} м).", { m: here.accuracy }),
      });
    }
  }, [here, store, flyTo]);

  const boardsRef = useRef<BoardsResult | null>(null);

  // A board that introduces itself with an id nobody has heard of becomes a
  // device on the spot. That is the whole "plug it in and it appears" flow:
  // the user then drags it to where the trap actually stands.
  const resolveDevice = useCallback(
    (boardId: string, initialGps?: LatLng): string => {
      let id = normaliseId(boardId);
      // A board never reports as the laptop camera's device: it would overwrite
      // the picture with sound. Such a board gets a device of its own.
      if (id === cameraIdRef.current) {
        const other = store.records.find((record) => record.id !== id && record.origin === "board");
        if (other) return other.id;
        id = store.suggestId();
      }
      if (store.has(id)) return id;
      if (isLegacyFakeDevice({ id }) && id !== "QRG-001") {
        return "QRG-001";
      }

      // Check if board currently has a GPS fix with coordinates
      const matchingBoard = boardsRef.current?.boards.find(
        (b) => b.boardId === id || b.deviceId === id,
      );
      const boardGps =
        matchingBoard?.gps?.fix &&
        typeof matchingBoard.gps.lat === "number" &&
        typeof matchingBoard.gps.lng === "number"
          ? { lat: matchingBoard.gps.lat, lng: matchingBoard.gps.lng }
          : null;
      const gps = initialGps ?? boardGps;
      // A board without GPS is plugged into this laptop: it is where the laptop is.
      const fallback = hereRef.current ?? PARK_CENTER;
      const lat = gps ? gps.lat : fallback.lat;
      const lng = gps ? gps.lng : fallback.lng;

      const record = store.add({
        id,
        name: tr("Датчик {id}", { id }),
        lat,
        lng,
        origin: "board",
        followGps: true,
      });

      if (gps) {
        flyTo({ lat, lng }, 14.5);
        setNotice({
          title: tr("GPS координаты получены"),
          text: tr("Датчик перемещён в {lat}, {lng}", {
            lat: lat.toFixed(5),
            lng: lng.toFixed(5),
          }),
        });
      } else {
        setNotice({
          title: tr("Новая плата: {id}", { id: record.id }),
          text: tr(
            "Она добавлена в систему и пока стоит в центре карты. Если у платы есть GPS, метка сама переместится по его координатам, как только они будут надёжными; иначе откройте её и нажмите «Переставить».",
          ),
        });
      }
      return record.id;
    },
    [store, flyTo],
  );

  // The laptop microphone must work on a fresh browser too: with no device on the
  // map it makes one for itself, at the middle of the view, named "Laptop".
  const ensureLaptopDevice = useCallback((): string => {
    const existing = store.records.find((record) => record.id !== cameraDeviceId);
    if (existing) return existing.id;
    const at = viewCenter();
    const record = store.add({
      id: store.suggestId(),
      name: tr("Тестовый микрофон"),
      lat: at.lat,
      lng: at.lng,
      origin: "manual",
    });
    setSensorDeviceId(record.id);
    setNotice({
      title: tr("Добавлено устройство «Тестовый микрофон»"),
      text: tr("Микрофон ноутбука отчитывается от него. Перетащите его на карте, куда нужно."),
    });
    return record.id;
  }, [store, viewCenter, cameraDeviceId]);

  // The laptop camera gets a device of its own, made the same way; a deleted
  // one is not brought back until the camera is switched on again.
  const ensureCameraDevice = useCallback((): string => {
    const known = loadCameraDeviceId();
    if (known && store.has(known)) {
      setCameraStoredId(known);
      return known;
    }
    const at = viewCenter();
    const record = store.add({
      id: nextCameraDeviceId(store.records),
      name: tr("Камера ноутбука"),
      lat: at.lat,
      lng: at.lng,
      origin: "manual",
      followGps: false,
    });
    saveCameraDeviceId(record.id);
    setCameraStoredId(record.id);
    setNotice({
      title: tr("Добавлено устройство «Камера ноутбука»"),
      text: tr("Камера ноутбука отчитывается от него. Перетащите его на карте, куда нужно."),
    });
    return record.id;
  }, [store, viewCenter]);

  const hasDevice = useCallback(
    (id: string) => store.has(id),
    [store],
  );

  // GPS moves a device only by a real
  // distance: consumer GPS wanders a few metres on its own, and a marker that
  // twitches every two seconds is noise, not information.
  // Live positions arrive here already through the quality gate
  // (shouldFollowGps: fix, ≥4 satellites, HDOP ≤5). A cached NVS position may
  // place the device only while it has never been placed — still on the spot
  // where it was dropped at creation (mayAutoPlaceFromCached); after a live fix
  // or a drag, a stale cache must not pull the marker back.
  const storeRef = useRef(store);
  storeRef.current = store;
  const onFix = useCallback(
    (deviceId: string, point: LatLng, source: GpsPlacementSource) => {
      const record = storeRef.current.records.find((r) => r.id === deviceId);
      if (!record) {
        storeRef.current.add({
          id: deviceId,
          name: tr("Датчик {id}", { id: deviceId }),
          lat: point.lat,
          lng: point.lng,
          origin: "board",
          followGps: true,
        });
        flyTo(point, Math.max(14, mapRef.current?.getZoom() ?? 14));
        setNotice({
          title: tr("GPS координаты получены"),
          text: tr("Датчик перемещён в {lat}, {lng}", {
            lat: point.lat.toFixed(5),
            lng: point.lng.toFixed(5),
          }),
        });
        return;
      }

      if (source === "cached" && !mayAutoPlaceFromCached(record, PARK_CENTER)) return;

      const wasAtParkCenter =
        Math.abs(record.lat - PARK_CENTER.lat) < 0.001 &&
        Math.abs(record.lng - PARK_CENTER.lng) < 0.001;
      const dist = distanceMeters(record, point);

      if (dist < GPS_MOVE_METERS && !wasAtParkCenter) return;

      storeRef.current.update(deviceId, {
        lat: point.lat,
        lng: point.lng,
        followGps: true,
      });

      const isFar = wasAtParkCenter || dist > 30;
      if (isFar) {
        flyTo(point, Math.max(14, mapRef.current?.getZoom() ?? 14));
        setNotice({
          title: tr("GPS координаты получены"),
          text: tr("Датчик перемещён в {lat}, {lng}", {
            lat: point.lat.toFixed(5),
            lng: point.lng.toFixed(5),
          }),
        });
      }
    },
    [flyTo],
  );

  const boards = useBoards({
    publish,
    resolveDevice,
    hasDevice,
    fallbackDeviceId: sensorDeviceId || null,
    onFix,
    ...network.handlers,
  });
  boardsRef.current = boards;

  // ── Сеть LoRa ───────────────────────────────────────────────────────

  const receiverConnected = boards.boards.some((board) => board.receiver && board.state === "listening");

  // Вся сеть в кадре; слева колонка панелей, поэтому отступ слева больше.
  const fitNetwork = useCallback((points: LatLng[]) => {
    const map = mapRef.current;
    if (!map || points.length === 0) return;
    const lngs = points.map((point) => point.lng);
    const lats = points.map((point) => point.lat);
    const wide = window.matchMedia("(min-width: 768px)").matches;
    map.fitBounds(
      [
        [Math.min(...lngs), Math.min(...lats)],
        [Math.max(...lngs), Math.max(...lats)],
      ],
      { padding: wide ? { top: 90, bottom: 90, left: 440, right: 90 } : 50, duration: 1400, maxZoom: 13 },
    );
  }, []);

  const simulateNetwork = useCallback(() => {
    network.simulate();
    fitNetwork([DEMO_NETWORK.base, ...Object.keys(DEMO_NETWORK.nodes).map((id) => demoPosition(Number(id)))]);
  }, [network, fitNetwork]);

  // Первые пакеты от настоящего приёмника — один раз показываем сеть целиком.
  const networkFitted = useRef(false);
  const { hasData: networkHasData } = network.view;
  useEffect(() => {
    if (!networkHasData || networkFitted.current) return;
    networkFitted.current = true;
    if (network.simulating) return;
    fitNetwork([network.view.base.position, ...network.view.nodes.map((node) => node.position)]);
  }, [networkHasData, network.simulating, network.view, fitNetwork]);

  const setFarNode = useCallback(
    (on: boolean) => {
      const farNode = on ? DEMO_NETWORK.farNode : 0;
      void boards
        .setFarNode(farNode)
        .then((sent) => {
          if (sent) network.noteFarNode(farNode);
        })
        .catch((error: unknown) => {
          setNotice({
            title: tr("Приёмник не ответил"),
            text: error instanceof Error ? error.message : String(error),
          });
        });
    },
    [boards, network],
  );

  const selectNode = useCallback(
    (node: NodeView) => flyTo(node.position, Math.max(12.5, mapRef.current?.getZoom() ?? 12.5)),
    [flyTo],
  );

  // Тревога ведёт к ловушке: туда, где её рисует сеть, иначе — по GPS пакета.
  const alertPosition = useCallback(
    (alert: LoraAlert): LatLng | null =>
      network.positionOf(alert.nodeId) ?? (alert.lat !== null && alert.lng !== null ? { lat: alert.lat, lng: alert.lng } : null),
    [network],
  );

  const counts = useMemo(
    () => ({
      all: devices.length,
      alert: devices.filter((device) => device.status === "alert").length,
      online: devices.filter((device) => device.status === "online").length,
      offline: devices.filter((device) => device.status === "offline").length,
    }),
    [devices],
  );

  const listeningBoards = boards.boards.filter((board) => board.state === "listening").length;
  const connection: ConnectionState = listeningBoards > 0 || micOn || cameraOn ? "live" : "idle";
  const connectionParts = [
    ...(listeningBoards > 0 ? [`${listeningBoards} ${plural(listeningBoards, "плата", "платы", "плат")}`] : []),
    ...(micOn ? [t("микрофон")] : []),
    ...(cameraOn ? [t("камера")] : []),
  ];
  const connectionDetail = connectionParts.length > 0 ? connectionParts.join(" + ") : undefined;

  const visible = useMemo(
    () => (filter === "all" ? devices : devices.filter((device) => device.status === filter)),
    [devices, filter],
  );

  // Read through the live list so the panel follows realtime updates.
  const selected = useMemo(
    () => devices.find((device) => device.id === selectedId) ?? null,
    [devices, selectedId],
  );

  const selectedBoard = useMemo(
    () => (selected ? (boards.boards.find((board) => board.deviceId === selected.id) ?? null) : null),
    [boards.boards, selected],
  );


  // Boards and the laptop microphone never report as the camera's device.
  const sensorDevices = useMemo(
    () => devices.filter((device) => device.id !== cameraDeviceId),
    [devices, cameraDeviceId],
  );

  const sensorTarget = useMemo(
    () => devices.find((device) => device.id === sensorDeviceId) ?? null,
    [devices, sensorDeviceId],
  );

  const select = useCallback(
    (device: Device) => {
      setSelectedId(device.id);
      setListOpen(false);
      flyTo(device);
    },
    [flyTo],
  );

  const selectById = useCallback(
    (id: string) => {
      const device = devices.find((d) => d.id === id);
      if (device) select(device);
    },
    [devices, select],
  );

  // ── Add / edit / move / delete ──────────────────────────────────────

  const openAdd = useCallback(() => {
    const at = viewCenter();
    setForm({ mode: "add", initial: { id: store.suggestId(), name: "", lat: at.lat, lng: at.lng } });
    setDraft(null);
    setPicking(false);
    setListOpen(false);
    setSelectedId(null);
  }, [store, viewCenter]);

  const openEdit = useCallback((device: Device) => {
    setForm({
      mode: "edit",
      initial: { id: device.id, name: device.name, lat: device.lat, lng: device.lng },
    });
    setDraft(null);
    setPicking(false);
    setSelectedId(null);
  }, []);

  const openMove = useCallback(
    (device: Device) => {
      openEdit(device);
      setDraft({ lat: device.lat, lng: device.lng });
      setPicking(true);
    },
    [openEdit],
  );

  const closeForm = useCallback(() => {
    setForm(null);
    setPicking(false);
    setDraft(null);
  }, []);

  const submitForm = useCallback(
    (values: DeviceFormValues) => {
      if (!form) return;
      if (form.mode === "add") {
        const record = store.add(values);
        setNotice({
          title: tr("Устройство «{name}» добавлено", { name: displayDeviceName(record, tr) }),
          text: tr("ID {id}. Подключите плату — она найдёт устройство по этому ID.", { id: record.id }),
        });
        setSelectedId(record.id);
        flyTo(record, 13.5);
      } else {
        store.update(form.initial.id, { name: values.name, lat: values.lat, lng: values.lng });
        setSelectedId(form.initial.id);
        flyTo(values);
      }
      closeForm();
    },
    [form, store, flyTo, closeForm],
  );

  const deleteDevice = useCallback(
    (device: Device) => {
      store.remove(device.id);
      forget(device.id);
      setSelectedId(null);
      setNotice({
        title: tr("Устройство «{name}» удалено", { name: displayDeviceName(device, tr) }),
        text: tr("Точка и её история убраны с этого ноутбука."),
      });
    },
    [store, forget],
  );

  const writeId = useCallback((board: Board) => boards.writeId(board.key), [boards]);
  const onSnapshot = useCallback((board: Board) => boards.requestSnapshot(board.key), [boards]);

  const moveToGps = useCallback(
    (device: Device) => {
      const gps = boards.boards.find((board) => board.deviceId === device.id)?.gps;
      // A person asked for it, so any live fix will do and, without one, the
      // cached NVS position; the button in DevicePanel says which it will use.
      const position = manualGpsPosition(gps);
      if (!position) return;
      store.update(device.id, { lat: position.lat, lng: position.lng });
      flyTo({ lat: position.lat, lng: position.lng });
    },
    [store, boards.boards, flyTo],
  );

  const pick = useMemo(
    () => (picking ? { draft, onPick: (point: LatLng) => setDraft(point) } : null),
    [picking, draft],
  );

  return (
    <div className="flex h-[100dvh] flex-col overflow-hidden">
      <Header connection={connection} detail={connectionDetail} />

      <div className="relative flex min-h-0 flex-1">
        {/* Sidebar — a drawer under md, a column from md up */}
        <aside
          className={`absolute inset-y-0 left-0 z-30 flex w-[85%] max-w-[344px] flex-col bg-canvas border-r border-edge transition-transform duration-300 ease-apple
            md:relative md:w-[344px] md:translate-x-0
            ${listOpen ? "translate-x-0 shadow-lifted" : "-translate-x-full md:shadow-none"}`}
        >
          <div className="space-y-3 px-5 pb-4 pt-5">
            <StatsBar
              total={devices.length}
              online={counts.online + counts.alert}
              alerts={counts.alert}
              onAdd={openAdd}
            />
            <SegmentedControl value={filter} onChange={setFilter} counts={counts} />
          </div>
          <div className="scrollbar-none flex-1 overflow-y-auto px-5 pb-8">
            <DeviceList
              devices={visible}
              boards={boards.boards}
              total={devices.length}
              filter={filter}
              selectedId={selectedId}
              onSelect={select}
              onAdd={openAdd}
              onClearAll={store.clearAll}
              now={now}
              loading={!store.hydrated}
            />
          </div>
          {!debug && (
            <div className="flex justify-end px-5 pb-4">
              <button
                type="button"
                onClick={() => setDebug(true)}
                className="text-[12px] text-faint transition-colors duration-300 ease-apple hover:text-muted"
              >
                {t("Сервис")}
              </button>
            </div>
          )}
        </aside>

        {listOpen && (
          <div
            onClick={() => setListOpen(false)}
            aria-hidden="true"
            className="absolute inset-0 z-20 animate-fade-in bg-black/45 md:hidden"
          />
        )}

        <main className="relative min-w-0 flex-1">
          <DeviceMap
            devices={visible}
            selectedId={selectedId}
            onSelect={select}
            mapRef={mapRef}
            pick={pick}
            loraAlerts={realLoraAlerts}
            interactiveLayerIds={wildlifeLayerIds}
            onFeatureClick={onWildlifeClick}
          >
            <WildlifeMapLayers layers={wildlife} />
            <LoraNetworkLayer view={network.view} flights={network.state.flights} />
          </DeviceMap>

          {!picking && (
            <>
              <WildlifeControls layers={wildlife} />
              <WildlifeLegend layers={wildlife} />
            </>
          )}

          {/* Drawer handle, mobile only */}
          <button
            type="button"
            onClick={() => setListOpen(true)}
            className="glass absolute left-4 top-4 z-10 flex items-center gap-2 rounded-full px-4 py-2.5 text-[13px] font-medium shadow-card transition-all duration-300 ease-apple active:scale-95 md:hidden"
          >
            <svg width="13" height="11" viewBox="0 0 13 11" aria-hidden="true">
              <path
                d="M1 1.5h11M1 5.5h11M1 9.5h11"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
            {t("Устройства")}
          </button>

          {/* The sensor and camera panels get out of the way while a point is
              being picked, but they stay mounted: they run the neural nets for
              the boards, the microphone and the camera, so unmounting them
              would switch recognition off. */}
          <div className={!picking ? "contents" : "hidden"}>
            {/* Top-left: the layers button owns the top-right, and the map
                attribution must stay visible bottom-left — it is the tile
                licensing condition. The column itself lets clicks through. */}
            <div className="pointer-events-none absolute inset-x-4 top-16 z-30 flex max-h-[calc(100%-5rem)] flex-col gap-3 md:inset-x-auto md:left-4 md:top-4 md:z-10 md:max-h-[calc(100%-2rem)] md:w-[360px] lg:w-[380px]">
            <SensorPanel
              devices={sensorDevices}
              boards={boards}
              sensorDeviceId={sensorDeviceId}
              onSensorDeviceChange={setSensorDeviceId}
              target={sensorTarget}
              publish={publish}
              onSelectDevice={selectById}
              onMicChange={setMicOn}
              sensitivity={sensitivity}
              onSensitivityChange={setSensitivity}
              onEnsureDevice={ensureLaptopDevice}
            />
            <CameraPanel
              deviceId={cameraDeviceId}
              onEnsureDevice={ensureCameraDevice}
              publishVision={publishVision}
              onCameraChange={setCameraOn}
              describeDevice={describeDevice}
            />
            <LoraNetworkPanel
              view={network.view}
              state={network.state}
              now={network.now}
              receiverConnected={receiverConnected}
              onFarNodeChange={setFarNode}
              simulating={network.simulating}
              onSimulate={simulateNetwork}
              onSelectNode={selectNode}
            />
            {lora.available && (
              <LoraAlertsPanel
                alerts={lora.alerts}
                storage={lora.storage}
                now={now}
                canLocate={(alert) => alertPosition(alert) !== null}
                onSelect={(alert) => {
                  const at = alertPosition(alert);
                  if (at) flyTo(at, Math.max(13, mapRef.current?.getZoom() ?? 13));
                }}
              />
            )}
            </div>
          </div>

          {notice && !picking && <MapNotice title={notice.title}>{notice.text}</MapNotice>}
        </main>

        <DevicePanel
          device={form ? null : selected}
          board={selectedBoard}
          now={now}
          onClose={() => setSelectedId(null)}
          onEdit={openEdit}
          onMove={openMove}
          onDelete={deleteDevice}
          onWriteId={writeId}
          onSnapshot={onSnapshot}
          onMoveToGps={moveToGps}
        />

        {form && (
          <DeviceForm
            key={`${form.mode}-${form.initial.id}`}
            mode={form.mode}
            initial={form.initial}
            takenIds={store.records.map((record) => record.id)}
            picking={picking}
            draft={draft}
            onStartPick={(current) => {
              setDraft(current);
              setPicking(true);
              setListOpen(false);
              if (current) flyTo(current, Math.max(12, mapRef.current?.getZoom() ?? 12));
            }}
            onStopPick={() => setPicking(false)}
            onSubmit={submitForm}
            onCancel={closeForm}
          />
        )}
      </div>
    </div>
  );
}
