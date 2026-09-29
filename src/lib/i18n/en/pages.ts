/**
 * English text for the incident journal, the inspection act, the audio
 * analyser and the self-test page.
 */
export const PAGES: Record<string, string> = {
  // Audio visualizer and analyser window
  "В эфире · Web Audio": "Live · Web Audio",
  "Датчик": "Sensor",
  "Ожидание звука": "Waiting for sound",
  "Реальный аудио-график и осциллограф": "Real audio graph and oscilloscope",
  "Комбо": "Combo",
  "Волна": "Wave",
  "Спектр": "Spectrum",
  "Водопад": "Waterfall",
  "Усиление сигнала (Gain boost)": "Signal gain (Gain boost)",
  "Возобновить": "Resume",
  "Заморозить кадр": "Freeze frame",
  "Развернуть график на весь экран": "Expand the graph to full screen",
  "Развернуть в детальный монитор": "Expand into the detailed monitor",
  "Аудио осциллограмма и частотная диаграмма": "Audio waveform and frequency diagram",
  "ЗАМОРОЖЕНО": "FROZEN",
  "Текущий датчик": "Current sensor",
  "Детальный аудио-анализатор и осциллограф": "Detailed audio analyser and oscilloscope",
  "Акустическая лаборатория и осциллограф": "Acoustic lab and oscilloscope",
  "Анализ звуковых волн и спектра в реальном времени (60 FPS)": "Real-time analysis of sound waves and spectrum (60 FPS)",
  "Сохранить снимок графика в PNG": "Save a snapshot of the graph as PNG",
  "Снимок PNG": "PNG snapshot",
  "Закрыть окно": "Close window",
  "Уровень звука": "Sound level",
  "Громко": "Loud",
  "Норма": "Normal",
  "Пиковая частота": "Peak frequency",
  "Низкие басы": "Low bass",
  "Средние частоты": "Mid frequencies",
  "Высокие частоты": "High frequencies",
  "Распознавание": "Recognition",
  "Слушает": "Listening",
  "Аудио-тракт": "Audio path",
  "16 кГц · INMP441": "16 kHz · INMP441",
  "48 кГц · Микрофон": "48 kHz · Microphone",
  "Признаки классификатора:": "Classifier cues:",

  // Incident journal
  "Журнал инцидентов и тревог": "Incident and alert journal",
  "событие": "event",
  "события": "events",
  "событий": "events",
  "Оперативная фиксация акустических и визуальных тревог для егерского контроля «Охотзоопром»":
    "Live recording of acoustic and visual alerts for the ranger control of “Okhotzooprom”",
  "Выгрузить отфильтрованные события в CSV файл": "Export the filtered events to a CSV file",
  "Экспорт CSV": "Export CSV",
  "Вы уверены, что хотите очистить историю тревог?": "Are you sure you want to clear the alert history?",
  "Очистить журнал": "Clear journal",
  "Очистить": "Clear",
  "Угроза:": "Threat:",
  "Все классы": "All classes",
  "Устройство:": "Device:",
  "Все устройства": "All devices",
  "Период:": "Period:",
  "1 час": "1 hour",
  "Сегодня": "Today",
  "24 часа": "24 hours",
  "В выбранном интервале инцидентов не зафиксировано": "No incidents were recorded in the selected period",
  "При возникновении выстрелов, шума бензопилы или появлении человека система автоматически занесет событие в данный журнал.":
    "When gunshots, chainsaw noise or a person appear, the system automatically adds an event to this journal.",
  "Время": "Time",
  "Угроза / Класс": "Threat / Class",
  "Уверенность": "Confidence",
  "Устройство": "Device",
  "Источник / Причины": "Source / Reasons",
  "Фото": "Photo",
  "Действие": "Action",
  "Показать на карте": "Show on map",
  "Акустический отпечаток подтвержден": "Acoustic fingerprint confirmed",
  "Просмотреть фото с камеры": "View the camera photo",
  "Кадр": "Frame",
  "Акт для инспекции": "Inspection report",
  "Фотоловушка CCTV Qorgau": "Qorgau CCTV camera trap",

  // CSV export headers
  "№ п/п": "No.",
  "ID инцидента": "Incident ID",
  "Дата и время (ISO)": "Date and time (ISO)",
  "Дата и время (Местное)": "Date and time (local)",
  "ID устройства": "Device ID",
  "Название датчика / поста": "Sensor / post name",
  "Широта (Lat)": "Latitude (Lat)",
  "Долгота (Lng)": "Longitude (Lng)",
  "Класс опасности": "Threat class",
  "Достоверность (%)": "Reliability (%)",
  "Источник фиксации": "Detection source",
  "Акустические/визуальные признаки": "Acoustic / visual cues",
  "Правовая статья УК РК": "Criminal Code article (RK)",
  "Санкция законодательства РК": "Sanction under RK law",

  // Inspection act
  "Официальный акт фиксации правонарушения": "Official offence recording report",
  "Распечатать акт (PDF)": "Print the report (PDF)",
  "Министерство экологии и природных ресурсов Республики Казахстан":
    "Ministry of Ecology and Natural Resources of the Republic of Kazakhstan",
  "Комитет лесного хозяйства и животного мира · РГКП «ПО «Охотзоопром»":
    "Forestry and Wildlife Committee · RSE “PO “Okhotzooprom”",
  "Иле-Алатауский государственный национальный природный парк": "Ile-Alatau State National Nature Park",
  "Акт фиксации признаков экологического правонарушения": "Report on recording signs of an environmental offence",
  "Место: г. Алматы / Иле-Алатауский ГНПП": "Place: Almaty / Ile-Alatau SNNP",
  "Дата фиксации:": "Date recorded:",
  "Настоящий акт составлен на основании автоматической телеметрической фиксации аппаратно-программным комплексом мониторинга дикой природы":
    "This report was drawn up on the basis of automatic telemetry recording by the wildlife monitoring hardware and software system",
  "(акустическая станция с сенсором высокой чувствительности MEMS INMP441 и визуальный пост оптического слежения).":
    "(an acoustic station with a highly sensitive MEMS INMP441 sensor and a visual optical tracking post).",
  "Зафиксированное событие:": "Recorded event:",
  "Оборудование / Источник:": "Equipment / Source:",
  "Координаты фиксации:": "Coordinates of the recording:",
  "43.0561° N, 76.9848° E (Иле-Алатауский ГНПП)": "43.0561° N, 76.9848° E (Ile-Alatau SNNP)",
  "Точное время инцидента:": "Exact time of the incident:",
  "(время г. Астана / Алматы)": "(Astana / Almaty time)",
  "Акустический / оптический профиль:": "Acoustic / optical profile:",
  "Спектральный отпечаток подтвержден классификатором": "Spectral fingerprint confirmed by the classifier",
  "Приложение 1. Фотоматериал с автоматической фотоловушки / камеры поста":
    "Appendix 1. Photo material from the automatic camera trap / post camera",
  "Фотоснимок нарушения": "Photo of the violation",
  "Кадр синхронизирован с меткой времени детекции нейросетью. Наложен водяной знак CCTV QORGAU.":
    "The frame is synchronised with the neural network's detection timestamp. A CCTV QORGAU watermark is applied.",
  "Правовая квалификация деяния (Законодательство Республики Казахстан):":
    "Legal qualification of the act (legislation of the Republic of Kazakhstan):",
  "Дополнительные применимые нормы:": "Additional applicable provisions:",
  "Статья 339 УК РК": "Article 339 of the Criminal Code of the RK",
  "(ответственность за уничтожение или угрозу редким краснокнижным видам — снежный барс / Uncia uncia, архар, тяньшанский медведь),":
    "(liability for the destruction of, or threat to, rare Red Book species — snow leopard / Uncia uncia, argali, Tien Shan bear),",
  "Статья 380 КоАП РК": "Article 380 of the Administrative Offences Code of the RK",
  "(нарушение режима охраны ООПТ).": "(violation of the protection regime of specially protected natural areas).",
  "Постановление и оперативные указания:": "Order and operational instructions:",
  "Передать координаты сектора инцидента дежурному экипажу егерского патруля РГКП «ПО «Охотзоопром» для немедленного перехвата.":
    "Pass the coordinates of the incident sector to the duty crew of the ranger patrol of RSE “PO “Okhotzooprom” for immediate interception.",
  "Приобщить настоящий акт и цифровую телеметрию к материалам протокола задержания и направить в природоохранную полицию.":
    "Attach this report and the digital telemetry to the detention protocol materials and send them to the environmental police.",
  "Произвести осмотр прилегающей территории на предмет обнаружения гильз, капканов, следов шин или незаконно срубленной древесины.":
    "Inspect the surrounding area for cartridge cases, traps, tyre tracks or illegally felled timber.",
  "Дежурный оператор системы «QORGAU»:": "Duty operator of the “QORGAU” system:",
  "(подпись)": "(signature)",
  "/ оператор смены /": "/ shift operator /",
  "Государственный инспектор «Охотзоопром»:": "State inspector of “Okhotzooprom”:",
  "Электронный идентификатор:": "Electronic identifier:",
  "Сформировано АПК QORGAU · FLL BIOGLOW 2026-2027": "Generated by the QORGAU hardware-software system · FLL BIOGLOW 2026-2027",

  // Legal qualifications (src/lib/export/inspectionAct.ts)
  "ст. 337 УК РК": "Art. 337 CC RK",
  "Статья 337 Уголовного кодекса РК": "Article 337 of the Criminal Code of the RK",
  "Незаконная охота": "Illegal hunting",
  "Охота с применением огнестрельного оружия на особо охраняемых природных территориях (ООПТ) либо в отношении редких и находящихся под угрозой исчезновения видов. Наказывается штрафом до 3000 МРП либо лишением свободы на срок до 3 лет с конфискацией орудий охоты и транспортных средств.":
    "Hunting with firearms in specially protected natural areas or targeting rare and endangered species. Punishable by a fine of up to 3000 MCI or imprisonment for up to 3 years, with confiscation of hunting equipment and vehicles.",
  "ст. 340 УК РК": "Art. 340 CC RK",
  "Статья 340 Уголовного кодекса РК": "Article 340 of the Criminal Code of the RK",
  "Незаконная порубка, уничтожение или повреждение деревьев и кустарников": "Illegal felling, destruction or damage of trees and shrubs",
  "Незаконная порубка деревьев, входящих в лесной фонд особо охраняемых природных территорий национального парка. Наказывается штрафом до 1000 МРП, исправительными работами либо арестом до 50 суток.":
    "Illegal felling of trees belonging to the forest fund of the national park's specially protected areas. Punishable by a fine of up to 1000 MCI, corrective labour or arrest for up to 50 days.",
  "ст. 337 ч. 4 УК РК / ст. 380 КоАП РК": "Art. 337 pt. 4 CC RK / Art. 380 AOC RK",
  "Статья 337 ч. 4 УК РК / Статья 380 КоАП РК": "Article 337 part 4 of the Criminal Code of the RK / Article 380 of the Administrative Offences Code of the RK",
  "Незаконная охота с применением механических транспортных средств / Нарушение режима ООПТ":
    "Illegal hunting using motor vehicles / Violation of the protected-area regime",
  "Применение механических транспортных средств при незаконной охоте либо въезд автотранспорта в заповедное ядро нацпарка. Влечет конфискацию транспорта и уголовную ответственность до 5 лет лишения свободы.":
    "Use of motor vehicles for illegal hunting, or driving a vehicle into the protected core of the national park. Entails confiscation of the vehicle and criminal liability of up to 5 years' imprisonment.",
  "ст. 337 / ст. 339 УК РК": "Art. 337 / Art. 339 CC RK",
  "Статья 337 / Статья 339 Уголовного кодекса РК": "Article 337 / Article 339 of the Criminal Code of the RK",
  "Попытка незаконной охоты / Незаконное обращение с редкими видами (снежный барс, архар)":
    "Attempted illegal hunting / Illegal handling of rare species (snow leopard, argali)",
  "Нахождение в зоне покоя нацпарка вне туристических троп, создание угрозы популяциям снежного барса (Uncia uncia) и тяньшанского бурого медведя. Наказывается лишением свободы на срок от 3 до 7 лет.":
    "Being in the national park's quiet zone off the tourist trails, endangering populations of the snow leopard (Uncia uncia) and the Tien Shan brown bear. Punishable by imprisonment for 3 to 7 years.",
  "ст. 337 УК РК / ст. 382 КоАП РК": "Art. 337 CC RK / Art. 382 AOC RK",
  "Статья 337 УК РК / Статья 382 КоАП РК": "Article 337 of the Criminal Code of the RK / Article 382 of the Administrative Offences Code of the RK",
  "Незаконная охота с охотничьими собаками без путевки и разрешения": "Illegal hunting with hunting dogs without a permit or licence",
  "Нахождение в охотничьих угодьях нацпарка с собаками охотничьих пород приравнивается к производству охоты. Штраф с конфискацией добычи и лишением права охоты.":
    "Being in the national park's hunting grounds with hunting-breed dogs is treated as hunting. A fine with confiscation of the catch and loss of hunting rights.",
  "ст. 339 УК РК": "Art. 339 CC RK",
  "Статья 339 Уголовного кодекса РК": "Article 339 of the Criminal Code of the RK",
  "Мониторинг краснокнижной фауны (дикие звери, редкие птицы)": "Monitoring of Red Book fauna (wild animals, rare birds)",
  "Особая охрана среды обитания краснокнижных животных Иле-Алатау.": "Special protection of the habitat of Red Book animals of Ile-Alatau.",
  "Фоновый мониторинг": "Background monitoring",
  "Экологический мониторинг": "Environmental monitoring",
  "Естественные природные шумы": "Natural ambient noises",
  "Штатный акустический фон лесного массива.": "Normal acoustic background of the forest.",
  "Фоновая тишина": "Background silence",

  // Self-test page
  "Проверка классификатора": "Classifier check",
  "Проверка классификатора — Qorgau": "Classifier check — Qorgau",
  "Восемь звуков синтезируются прямо в браузере, и правильный ответ для каждого известен заранее. Классификатор их не видел — он получает те же признаки, что приходят с платы. Обновите страницу: сигналы генерируются заново со случайным шумом.":
    "Eight sounds are synthesised right in the browser, and the correct answer for each is known in advance. The classifier has not seen them — it receives the same features that come from the board. Refresh the page: the signals are generated again with random noise.",
  "Это быстрая проверка «ничего не сломалось». Настоящее качество меряется на полевых записях:":
    "This is a quick “nothing is broken” check. Real quality is measured on field recordings:",
  "и": "and",
  "— там же видно, сколько ложных тревог и пропусков.": "— it also shows how many false alarms and misses there are.",
  "считаю…": "counting…",
  "{passed} из {total} распознано верно": "{passed} of {total} recognised correctly",
  "верно": "correct",
  "ошибка — ожидалось «{label}»": "wrong — expected “{label}”",
  "уровень": "level",
  "дБ": "dB",
  "подъём": "attack",
  "тон": "tone",
  "шумность": "noisiness",
  "непрерывность": "continuity",
  "резких начал": "sharp onsets",
  "ровность": "steadiness",

  // About page
  "О проекте — Qorgau": "About — Qorgau",
};
