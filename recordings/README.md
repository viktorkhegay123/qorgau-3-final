# Записи с микрофона платы

Сюда кладутся WAV-файлы, снятые панелью **«Запись для калибровки»** на сайте. По ним подбираются пороги под ваш микрофон.

Имя файла начинается с класса: `speech-…`, `dog-…`, `chainsaw-…`, `gunshot-…`, `vehicle-…`, `silence-…`.

```
npm run check-wav -- recordings
npm run eval -- --dir recordings
```

Подробно: [docs/CALIBRATION.md](../docs/CALIBRATION.md).
