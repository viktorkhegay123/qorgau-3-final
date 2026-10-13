"use client";

import type { SupabaseClient } from "@supabase/supabase-js";
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

import { CLOUD_ENABLED, classifySignInError, type CloudPhoto } from "@/lib/cloud/config";
import { clearSignedUrlCache, subscribeCloudPhotos } from "@/lib/cloud/photos";
import { getSupabase } from "@/lib/cloud/supabase";
import { RETRY_MS, createUploader, type UploadClient } from "@/lib/cloud/uploader";
import { PHOTOS_CHANGED_EVENT, listPendingPhotos, markPhotoUploaded } from "@/lib/vision/photos";

/**
 * Вход егерей в облако снимков. Учётные записи заводит администратор в
 * панели Supabase, регистрации на сайте нет. Пока вход выполнен, здесь же
 * работает очередь отправки снимков и подписка на новые снимки из облака.
 *
 * Без настроек облака (CLOUD_ENABLED = false) провайдер ничего не делает и
 * отдаёт enabled: false — интерфейс прячет всё облачное.
 */

export interface CloudUser {
  id: string;
  email: string;
}

interface CloudAuthValue {
  enabled: boolean;
  /** The saved session has been read (or there is no cloud). */
  ready: boolean;
  user: CloudUser | null;
  client: SupabaseClient | null;
  /** Null on success, otherwise the Russian message (an i18n key). */
  signIn: (email: string, password: string) => Promise<string | null>;
  signOut: () => Promise<void>;
  /** Bumped whenever the cloud gained a snapshot: lists read themselves again. */
  cloudVersion: number;
  /** The newest snapshot announced by realtime, if any. */
  lastInsert: CloudPhoto | null;
}

const DISABLED: CloudAuthValue = {
  enabled: false,
  ready: true,
  user: null,
  client: null,
  signIn: async () => null,
  signOut: async () => {},
  cloudVersion: 0,
  lastInsert: null,
};

const CloudAuthContext = createContext<CloudAuthValue>(DISABLED);

function toUser(session: { user?: { id: string; email?: string | null } } | null): CloudUser | null {
  const user = session?.user;
  return user ? { id: user.id, email: user.email ?? "" } : null;
}

export function CloudAuthProvider({ children }: { children: React.ReactNode }) {
  if (!CLOUD_ENABLED) return <>{children}</>;
  return <CloudAuthInner>{children}</CloudAuthInner>;
}

function CloudAuthInner({ children }: { children: React.ReactNode }) {
  const [client, setClient] = useState<SupabaseClient | null>(null);
  const [ready, setReady] = useState(false);
  const [user, setUser] = useState<CloudUser | null>(null);
  const [cloudVersion, setCloudVersion] = useState(0);
  const [lastInsert, setLastInsert] = useState<CloudPhoto | null>(null);
  const [pending, setPending] = useState(0);

  const clientRef = useRef<SupabaseClient | null>(null);
  const userRef = useRef<CloudUser | null>(null);
  userRef.current = user;

  useEffect(() => {
    let cancelled = false;
    let unsubscribe = () => {};
    void (async () => {
      const supabase = await getSupabase();
      if (cancelled) return;
      if (!supabase) {
        setReady(true);
        return;
      }
      clientRef.current = supabase;
      setClient(supabase);
      try {
        const { data } = supabase.auth.onAuthStateChange((_event, session) => {
          setUser((current) => {
            const next = toUser(session);
            // Same person (a token refresh): keep the object, nothing re-renders.
            return current && next && current.id === next.id && current.email === next.email ? current : next;
          });
        });
        unsubscribe = () => data.subscription.unsubscribe();
        const { data: saved } = await supabase.auth.getSession();
        if (!cancelled) setUser(toUser(saved.session));
      } catch (err) {
        console.warn("[QORGAU] cloud session not read:", err);
      } finally {
        if (!cancelled) setReady(true);
      }
    })();
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  // The upload queue: one for the tab, sending only while someone is signed in.
  const uploader = useMemo(
    () =>
      createUploader({
        getClient: () => (userRef.current ? (clientRef.current as unknown as UploadClient | null) : null),
        store: { pending: listPendingPhotos, markUploaded: markPhotoUploaded },
        isOnline: () => typeof navigator === "undefined" || navigator.onLine !== false,
        onPending: (count) => setPending(count),
      }),
    [],
  );

  const userId = user?.id ?? null;

  useEffect(() => {
    if (!userId || !client) return;
    const kick = () => void uploader.run();
    kick();
    window.addEventListener("online", kick);
    // A new snapshot was saved locally. Marking one sent fires this too; that
    // pass finds nothing waiting and stops.
    window.addEventListener(PHOTOS_CHANGED_EVENT, kick);
    return () => {
      window.removeEventListener("online", kick);
      window.removeEventListener(PHOTOS_CHANGED_EVENT, kick);
    };
  }, [userId, client, uploader]);

  // Something is stuck (server down, slow network): try again every minute.
  useEffect(() => {
    if (!userId || !client || pending === 0) return;
    const timer = window.setInterval(() => void uploader.run(), RETRY_MS);
    return () => window.clearInterval(timer);
  }, [userId, client, pending, uploader]);

  // New snapshots from any computer, as they arrive.
  useEffect(() => {
    if (!userId || !client) return;
    return subscribeCloudPhotos(client, (photo) => {
      setLastInsert(photo);
      setCloudVersion((v) => v + 1);
    });
  }, [userId, client]);

  // A photo of ours reached the cloud: lists showing cloud photos refresh.
  const pendingBefore = useRef(pending);
  useEffect(() => {
    if (pending < pendingBefore.current) setCloudVersion((v) => v + 1);
    pendingBefore.current = pending;
  }, [pending]);

  const signIn = useCallback(async (email: string, password: string): Promise<string | null> => {
    const supabase = clientRef.current ?? (await getSupabase());
    if (!supabase) return "Нет связи с сервером";
    try {
      const { data, error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (error) {
        const kind = classifySignInError(error);
        if (kind === "credentials") return "Неверная почта или пароль";
        if (kind === "network") return "Нет связи с сервером";
        console.warn("[QORGAU] sign-in failed:", error.message);
        return "Не удалось войти. Попробуйте ещё раз.";
      }
      setUser(toUser(data.session));
      return null;
    } catch (err) {
      return classifySignInError(err) === "credentials" ? "Неверная почта или пароль" : "Нет связи с сервером";
    }
  }, []);

  const signOut = useCallback(async () => {
    const supabase = clientRef.current;
    setUser(null);
    clearSignedUrlCache();
    if (!supabase) return;
    try {
      // Local scope: signing out here does not end the ranger's other devices.
      await supabase.auth.signOut({ scope: "local" });
    } catch {
      /* the local session is gone either way */
    }
  }, []);

  const value = useMemo<CloudAuthValue>(
    () => ({ enabled: true, ready, user, client, signIn, signOut, cloudVersion, lastInsert }),
    [ready, user, client, signIn, signOut, cloudVersion, lastInsert],
  );

  return <CloudAuthContext.Provider value={value}>{children}</CloudAuthContext.Provider>;
}

export function useCloudAuth(): CloudAuthValue {
  return useContext(CloudAuthContext);
}
