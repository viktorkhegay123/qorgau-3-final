/**
 * English text for the cloud of snapshots (Supabase): signing in, the
 * gallery of all devices and the upload state of local snapshots.
 */
export const CLOUD: Record<string, string> = {
  // Header (src/components/CloudControls.tsx)
  "Войти": "Sign in",
  "Снимки": "Snapshots",
  "Снимки из облака": "Snapshots in the cloud",
  "Выйти из облака ({email})": "Sign out of the cloud ({email})",

  // Sign-in dialog
  "Вход в облако снимков": "Sign in to the snapshot cloud",
  "Снимки тревог будут видны с любого компьютера и телефона. Учётную запись выдаёт администратор.":
    "Alarm snapshots will be visible from any computer or phone. Your account is issued by the administrator.",
  "Почта": "Email",
  "Пароль": "Password",
  "Вхожу…": "Signing in…",
  "Неверная почта или пароль": "Wrong email or password",
  "Нет связи с сервером": "No connection to the server",
  "Не удалось войти. Попробуйте ещё раз.": "Could not sign in. Please try again.",

  // Gallery (src/components/CloudGallery.tsx)
  "Последние {n} снимков тревог со всех устройств.": "The latest {n} alarm snapshots from all devices.",
  "Загружаю снимки…": "Loading snapshots…",
  "Не удалось загрузить снимки из облака.": "Could not load snapshots from the cloud.",
  "В облаке пока нет снимков.": "No snapshots in the cloud yet.",

  // Upload state of a local snapshot, service mode (src/components/AlarmPhotos.tsx)
  "отправлено": "sent",
  "не отправлено": "not sent",
};
