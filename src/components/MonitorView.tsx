"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MapRef } from "react-map-gl/maplibre";

import { DeviceForm, type DeviceFormValues } from "@/components/DeviceForm";
import { DeviceList } from "@/components/DeviceList";
import { DeviceMap, type LatLng } from "@/components/DeviceMap";
import { DevicePanel } from "@/components/DevicePanel";
import { Header, type ConnectionState } from "@/components/Header";
import { SegmentedControl } from "@/components/SegmentedControl";
import { SensorPanel } from "@/components/SensorPanel";
import { StatsBar } from "@/components/StatsBar";
import { IncidentHistoryModal } from "@/components/IncidentHistoryModal";
import { useDebugMode } from "@/context/DebugModeContext";
import { useDocumentTitle, useLang } from "@/context/LanguageContext";
import { InspectionActModal } from "@/components/InspectionActModal";
import { useAlertSiren } from "@/hooks/useAlertSiren";
import { useBoards, type Board, type BoardsResult } from "@/hooks/useBoards";
import { useDeviceStore } from "@/hooks/useDeviceStore";
import { useDevices } from "@/hooks/useDevices";
import { useNow } from "@/hooks/useNow";
import { useReadings } from "@/hooks/useReadings";
import { PARK_CENTER, isLegacyFakeDevice, isValidId, normaliseId } from "@/lib/devices/store";
import { distanceMeters } from "@/lib/geo";
import {
  manualGpsPosition,
  mayAutoPlaceFromCached,
  shouldFollowGps,
  type GpsPlacementSource,
} from "@/lib/gps";
import { tr } from "@/lib/i18n";
import { plural } from "@/lib/time";
import type { Device, DeviceFilter, SoundEvent } from "@/lib/types";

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
  const {
    readings,
    summaries,
    events,
    publish,
    forget,
    clearEvents,
    sensitivity,
    setSensitivity,
  } = useReadings();
  const devices = useDevices(store.records, readings, summaries);
  const now = useNow();
  const mapRef = useRef<MapRef | null>(null);

  const [filter, setFilter] = useState<DeviceFilter>("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [listOpen, setListOpen] = useState(false);
  const [sensorDeviceId, setSensorDeviceId] = useState("");
  const [micOn, setMicOn] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  const [incidentsOpen, setIncidentsOpen] = useState(false);
  const [actEvent, setActEvent] = useState<SoundEvent | null>(null);

  const [form, setForm] = useState<FormState | null>(null);
  const [picking, setPicking] = useState(false);
  const [draft, setDraft] = useState<LatLng | null>(null);

  // The laptop's own sound needs a device to report as; keep the choice valid
  // as the roster changes, and pick the first one until the user chooses.
  useEffect(() => {
    if (store.records.some((record) => record.id === sensorDeviceId)) return;
    setSensorDeviceId(store.records[0]?.id ?? "");
  }, [store.records, sensorDeviceId]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // Where a new device lands before the user places it: the middle of the view.
  const viewCenter = useCallback((): LatLng => {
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

  const boardsRef = useRef<BoardsResult | null>(null);

  // A board that introduces itself with an id nobody has heard of becomes a
  // device on the spot. That is the whole "plug it in and it appears" flow:
  // the user then drags it to where the trap actually stands.
  const resolveDevice = useCallback(
    (boardId: string, initialGps?: LatLng): string => {
      const id = normaliseId(boardId);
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
      const lat = gps ? gps.lat : PARK_CENTER.lat;
      const lng = gps ? gps.lng : PARK_CENTER.lng;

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
    const existing = store.records[0];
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
  }, [store, viewCenter]);

  const hasDevice = useCallback(
    (id: string) => store.has(id),
    [store],
  );

  // GPS moves a device only when it is set to follow, and only by a real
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
  });
  boardsRef.current = boards;

  const counts = useMemo(
    () => ({
      all: devices.length,
      alert: devices.filter((device) => device.status === "alert").length,
      online: devices.filter((device) => device.status === "online").length,
      offline: devices.filter((device) => device.status === "offline").length,
    }),
    [devices],
  );

  const siren = useAlertSiren(counts.alert > 0);

  const listeningBoards = boards.boards.filter((board) => board.state === "listening").length;
  const connection: ConnectionState = listeningBoards > 0 || micOn ? "live" : "idle";
  const connectionDetail =
    listeningBoards > 0
      ? `${listeningBoards} ${plural(listeningBoards, "плата", "платы", "плат")}${micOn ? ` + ${t("микрофон")}` : ""}`
      : micOn
        ? t("микрофон")
        : undefined;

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

  const selectedEvents = useMemo(
    () => (selected ? events.filter((event) => event.deviceId === selected.id).reverse() : []),
    [events, selected],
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
        try {
          const record = store.add(values);
          setNotice({
            title: tr("{name} добавлено", { name: record.name }),
            text: tr("ID {id}. Подключите плату — она найдёт устройство по этому ID.", { id: record.id }),
          });
          setSelectedId(record.id);
          flyTo(record, 13.5);
        } catch (error) {
          setNotice({ title: tr("Не добавлено"), text: error instanceof Error ? error.message : String(error) });
          return;
        }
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
        title: tr("{name} удалено", { name: device.name }),
        text: tr("Точка и её история убраны с этого ноутбука."),
      });
    },
    [store, forget],
  );

  const writeId = useCallback((board: Board) => boards.writeId(board.key), [boards]);
  const onSnapshot = useCallback((board: Board) => boards.requestSnapshot(board.key), [boards]);

  const setFollowGps = useCallback(
    (device: Device, follow: boolean) => {
      store.update(device.id, { followGps: follow });
      // Switching it on should show its effect right away, not in two seconds.
      const gps = boards.boards.find((board) => board.deviceId === device.id)?.gps;
      // Same quality gate as the automatic updates.
      if (follow && gps && shouldFollowGps(gps) && gps.lat !== null && gps.lng !== null) {
        store.update(device.id, { lat: gps.lat, lng: gps.lng });
        flyTo({ lat: gps.lat, lng: gps.lng });
      }
    },
    [store, boards.boards, flyTo],
  );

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

  // The form is a debug tool: leaving debug mode closes it, and the point picking with it.
  useEffect(() => {
    if (!debug) closeForm();
  }, [debug, closeForm]);

  const pick = useMemo(
    () => (picking ? { draft, onPick: (point: LatLng) => setDraft(point) } : null),
    [picking, draft],
  );

  return (
    <div className="flex h-[100dvh] flex-col overflow-hidden">
      <Header
        connection={connection}
        detail={connectionDetail}
        incidentCount={events.length}
        onOpenIncidents={() => setIncidentsOpen(true)}
        isSirenMuted={siren.isMuted}
        onToggleSiren={siren.toggleMute}
        isSirenAlerting={counts.alert > 0}
      />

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
          />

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

          {/* The sensor panel is debug-only and gets out of the way while a point
              is being picked, but it stays mounted: it runs the neural net for the
              boards, so unmounting it would switch recognition off. */}
          <div className={debug && !picking ? "contents" : "hidden"}>
            <SensorPanel
              devices={devices}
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
          </div>

          {notice && !picking && <MapNotice title={notice.title}>{notice.text}</MapNotice>}
        </main>

        <DevicePanel
          device={form ? null : selected}
          board={selectedBoard}
          events={selectedEvents}
          now={now}
          onClose={() => setSelectedId(null)}
          onEdit={openEdit}
          onMove={openMove}
          onDelete={deleteDevice}
          onWriteId={writeId}
          onSnapshot={onSnapshot}
          onFollowGps={setFollowGps}
          onMoveToGps={moveToGps}
        />

        {debug && form && (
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

      {incidentsOpen && (
        <IncidentHistoryModal
          events={events}
          deviceIds={devices.map((d) => d.id)}
          onClose={() => setIncidentsOpen(false)}
          onClear={clearEvents}
          onSelectEventForAct={(ev) => {
            setIncidentsOpen(false);
            setActEvent(ev);
          }}
          onLocateOnMap={(lat, lng) => {
            setIncidentsOpen(false);
            flyTo({ lat, lng }, 14.5);
          }}
        />
      )}

      {actEvent && (
        <InspectionActModal
          event={actEvent}
          onClose={() => setActEvent(null)}
        />
      )}
    </div>
  );
}
