"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { isSirenMuted, playAlertSiren, playTestChime, setSirenMuted } from "@/lib/audio/siren";

export interface AlertSirenState {
  isMuted: boolean;
  toggleMute: () => void;
  playSiren: () => void;
  playTestBeep: () => void;
}

/**
 * Хук звукового оповещения оператора системы QORGAU.
 *
 * Следит за флагом активной тревоги (hasAlert: boolean).
 * При переходе в состояние тревоги воспроизводит сирену, если звук не заглушен (Mute).
 */
export function useAlertSiren(hasAlert: boolean): AlertSirenState {
  const [isMuted, setIsMutedState] = useState<boolean>(false);
  const prevAlertRef = useRef<boolean>(false);

  // Читаем начальное состояние Mute из localStorage при монтировании
  useEffect(() => {
    setIsMutedState(isSirenMuted());
  }, []);

  const toggleMute = useCallback(() => {
    setIsMutedState((prev) => {
      const next = !prev;
      setSirenMuted(next);
      if (!next) {
        // Проверочный сигнал при включении звука
        playTestChime();
      }
      return next;
    });
  }, []);

  const playSiren = useCallback(() => {
    playAlertSiren();
  }, []);

  const playTestBeep = useCallback(() => {
    playTestChime();
  }, []);

  // Срабатывание сирены при переходе любого устройства в статус alert
  useEffect(() => {
    if (hasAlert && !prevAlertRef.current) {
      playAlertSiren();
    }
    prevAlertRef.current = hasAlert;
  }, [hasAlert]);

  return {
    isMuted,
    toggleMute,
    playSiren,
    playTestBeep,
  };
}
