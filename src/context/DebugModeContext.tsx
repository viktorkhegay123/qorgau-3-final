"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";

/**
 * Debug mode ("Сервисный режим" / "Service mode" in the UI) shows the technical controls (board connection, neural net,
 * sensitivity, test sounds, device editing). Off by default; `?debug=1` in
 * the address turns it on and the choice is remembered.
 */
const DEBUG_STORAGE_KEY = "qorgau.debug.v1";

interface DebugModeContextValue {
  debug: boolean;
  setDebug: (debug: boolean) => void;
  toggleDebug: () => void;
}

const DebugModeContext = createContext<DebugModeContextValue | null>(null);

function save(debug: boolean) {
  try {
    localStorage.setItem(DEBUG_STORAGE_KEY, debug ? "on" : "off");
  } catch {}
}

export function DebugModeProvider({ children }: { children: React.ReactNode }) {
  const [debug, setDebugState] = useState(false);

  useEffect(() => {
    let initial = false;
    try {
      initial = localStorage.getItem(DEBUG_STORAGE_KEY) === "on";
    } catch {
      // localStorage unavailable
    }
    if (new URLSearchParams(window.location.search).get("debug") === "1") {
      initial = true;
      save(true);
    }
    setDebugState(initial);

    const onStorage = (event: StorageEvent) => {
      if (event.key === DEBUG_STORAGE_KEY) setDebugState(event.newValue === "on");
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const setDebug = useCallback((next: boolean) => {
    setDebugState(next);
    save(next);
  }, []);

  const toggleDebug = useCallback(() => {
    setDebugState((prev) => {
      save(!prev);
      return !prev;
    });
  }, []);

  return (
    <DebugModeContext.Provider value={{ debug, setDebug, toggleDebug }}>
      {children}
    </DebugModeContext.Provider>
  );
}

export function useDebugMode(): DebugModeContextValue {
  const ctx = useContext(DebugModeContext);
  if (!ctx) {
    return {
      debug: false,
      setDebug: () => {},
      toggleDebug: () => {},
    };
  }
  return ctx;
}
