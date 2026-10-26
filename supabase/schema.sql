-- Qorgau: облако снимков тревог камеры.
--
-- Вставьте весь файл в Supabase → SQL Editor → New query и нажмите Run.
-- Скрипт можно запускать повторно: всё, что уже создано, он пропускает или
-- пересоздаёт без потери данных. Подробности — docs/CLOUD.md.

-- 1. Таблица снимков. id — тот же uuid, что у снимка в браузере (IndexedDB),
--    поэтому повторная отправка не создаёт дубликат. created_by заполняется
--    сам: это пользователь, который отправил снимок.
create table if not exists public.alarm_photos (
  id uuid primary key,
  device_id text not null,
  device_name text,
  vision text not null check (vision in ('person', 'vehicle', 'weapon')),
  score int not null check (score between 0 and 100),
  taken_at timestamptz not null,
  lat double precision,
  lng double precision,
  storage_path text not null,
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

-- Сайт показывает снимки новыми первыми — по всем устройствам и по одному.
create index if not exists alarm_photos_taken_at_idx on public.alarm_photos (taken_at desc);
create index if not exists alarm_photos_device_taken_at_idx on public.alarm_photos (device_id, taken_at desc);

-- 2. Доступ к таблице. Включаем RLS: без политик ниже никто ничего не видит.
--    Анонимам (сайт без входа) доступа нет вовсе; вошедшие егеря видят все
--    снимки, добавляют только от своего имени и удаляют только свои.
alter table public.alarm_photos enable row level security;

revoke all on table public.alarm_photos from anon;
grant select, insert, delete on table public.alarm_photos to authenticated;

drop policy if exists "alarm_photos: authenticated read" on public.alarm_photos;
create policy "alarm_photos: authenticated read"
  on public.alarm_photos for select
  to authenticated
  using (true);

drop policy if exists "alarm_photos: insert own" on public.alarm_photos;
create policy "alarm_photos: insert own"
  on public.alarm_photos for insert
  to authenticated
  with check (created_by = (select auth.uid()));

drop policy if exists "alarm_photos: delete own" on public.alarm_photos;
create policy "alarm_photos: delete own"
  on public.alarm_photos for delete
  to authenticated
  using (created_by = (select auth.uid()));

-- 3. Хранилище картинок: закрытый бакет (ссылки на файлы — только временные,
--    подписанные), JPEG до 2 МБ. Путь файла: {device_id}/{id}.jpg.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('alarm-photos', 'alarm-photos', false, 2097152, array['image/jpeg'])
on conflict (id) do nothing;

-- 4. Доступ к файлам бакета: вошедшие читают все и загружают новые, удаляют
--    только свои. Анонимам — ничего.
drop policy if exists "alarm-photos: authenticated read" on storage.objects;
create policy "alarm-photos: authenticated read"
  on storage.objects for select
  to authenticated
  using (bucket_id = 'alarm-photos');

drop policy if exists "alarm-photos: authenticated upload" on storage.objects;
create policy "alarm-photos: authenticated upload"
  on storage.objects for insert
  to authenticated
  with check (bucket_id = 'alarm-photos');

drop policy if exists "alarm-photos: delete own" on storage.objects;
create policy "alarm-photos: delete own"
  on storage.objects for delete
  to authenticated
  using (bucket_id = 'alarm-photos' and owner_id = (select auth.uid())::text);

-- 5. Живое обновление: новые строки таблицы рассылаются открытым сайтам
--    (галерея «Снимки» дополняется сама). Проверка нужна, чтобы повторный
--    запуск не падал с ошибкой «таблица уже в публикации».
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'alarm_photos'
  ) then
    alter publication supabase_realtime add table public.alarm_photos;
  end if;
end
$$;


-- 5. Тревоги, принятые по LoRa (приёмник → POST /api/alert). Пишет и читает только
--    сервер сайта ключом service_role; RLS включён и политик нет, поэтому ни
--    анонимы, ни вошедшие пользователи напрямую к таблице не обращаются.
create table if not exists public.lora_alerts (
  id uuid primary key default gen_random_uuid(),
  node_id bigint not null,
  seq bigint not null,
  sound text not null,
  confidence int not null check (confidence between 0 and 100),
  lat double precision,
  lng double precision,
  rssi int,
  snr real,
  raw text not null,
  received_at timestamptz not null default now()
);

create index if not exists lora_alerts_received_at_idx on public.lora_alerts (received_at desc);

alter table public.lora_alerts enable row level security;
revoke all on table public.lora_alerts from anon, authenticated;