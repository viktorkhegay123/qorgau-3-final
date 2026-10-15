# Тестовые снимки для распознавания камеры

Только для проверки моделей (`scripts/test-vision.mjs`), на сайт не попадают.

- `people-bus.jpg` — https://ultralytics.com/images/bus.jpg · Ultralytics · пример из документации
- `truck.jpg` — https://commons.wikimedia.org/wiki/File:Ford_F-150_SVT_Raptor_(4374559975).jpg · Michael Gil from Calgary, AB, Canada · CC BY 2.0
- `rifle.jpg` — https://commons.wikimedia.org/wiki/File:Norwegian_soldier_with_a_G3_assault_rifle.jpg · Soldatnytt · CC BY 2.0
- `pistol.jpg` — https://commons.wikimedia.org/wiki/File:Ideal_Conceal,_Inc._Monticello,_MN_IC380_CAL._380_ACP_Handgun_Pistol_in_closed_configuration.jpg · Moops · CC0
- `forest-empty.jpg` — https://commons.wikimedia.org/wiki/File:Jan_Brueghel_(I)_-_Boslandschap_met_een_jager_in_schiethouding_-_1285_-_St%C3%A4del_Museum.jpg · Jan Brueghel the Elder · Public domain

## Модели

- `public/models/vision-coco.onnx` — YOLOv8n (COCO, 80 классов), Ultralytics, AGPL-3.0. Экспорт (ultralytics 8.4): `YOLO("yolov8n.pt").export(format="onnx", imgsz=(480, 640), opset=17, simplify=True)`. Вход `images` [1,3,480,640] — как кадр камеры, выход `output0` [1,84,6300].
- `public/models/vision-weapon.onnx` — YOLOv8 «Guns Detection» (https://huggingface.co/Zcket/gun_dtct, файл `yolov8_background1k_best.pt`, MIT; основа YOLOv8 — AGPL-3.0). Экспорт как выше, затем `onnxruntime.quantization.quantize_dynamic(..., weight_type=QUInt8)`. Один класс «оружие», выход `output0` [1,5,8400].

Проверка в Python (ultralytics 8.4, порог 0.25): оружие найдено на 6 из 6 явных снимков, ложных срабатываний на 10 снимках без оружия нет.

## Звук тревоги

- `public/audio/alarm.mp3` — https://commons.wikimedia.org/wiki/File:Alarm_-_Missile_Jettison.ogg · US Navy · public domain (PD-USGov-Military-Navy). Обрезано до 4 витков сирены, моно, MP3 112 кбит/с.
