/**
 * English text for the map layers: the poaching heat map, rare-species ranges,
 * their overlap, the legend and the sources. Keys are the Russian originals.
 */
export const WILDLIFE: Record<string, string> = {
  // Layers panel
  "Слои": "Layers",
  "Слои карты": "Map layers",
  "Браконьерство": "Poaching",
  "Анализ риска браконьерства": "Poaching Risk Analysis",
  "Тепловая карта браконьерства": "Poaching heat map",
  "Тепловая карта риска браконьерства": "Poaching risk heat map",
  "Тип события": "Event type",
  "Факторы риска браконьерства:": "Poaching risk factors:",
  "Миграционные пути и перевалы": "Migration routes & passes",
  "Сезон гона и кормовая база": "Prey concentration & rut season",
  "Водопои и подъезды техники": "Waterholes & vehicle access",
  "Двигатель": "Engine",
  "Период": "Period",
  "Сезонность": "Seasonality",
  "24 ч": "24 h",
  "Суточный": "24 h",
  "7 дней": "7 days",
  "30 дней": "30 days",
  "Осень (сейчас)": "Autumn (current)",
  "Всё время": "All time",
  "Все сезоны": "All seasons",
  "Событий на карте: {n}": "Events on the map: {n}",
  "Зон риска на карте: {n}": "Risk zones on map: {n}",
  "демо": "demo",
  "модель факторов": "factor model",
  "Пересечение с ареалами": "Overlap with ranges",
  "Высокая активность внутри ареала редкого вида": "High activity inside a rare species' range",
  "На крупном масштабе тепловая карта и пересечение скрыты, чтобы их нельзя было использовать как наводку. Отдалите карту.":
    "The heat map and the overlap are hidden when zoomed in so they cannot be used to pinpoint places. Zoom out.",
  "Ареалы редких видов": "Rare species ranges",
  "Показать все": "Show all",
  "Скрыть все": "Hide all",
  "Не удалось загрузить данные карты: {e}": "Could not load map data: {e}",

  // Legend and sources
  "Демо-данные, не реальные инциденты": "Demo data, not real incidents",
  "Прогнозная модель риска (миграции, кормовая база, рельеф)": "Predictive risk model (migrations, prey, terrain)",
  "низкая": "low",
  "высокая": "high",
  "активность": "activity",
  "вероятность": "probability",
  "низкая / средняя / высокая активность": "low / medium / high activity",
  "низкая / средняя / высокая вероятность": "low / medium / high probability",
  "пересечение": "overlap",
  "приблизительный ареал": "approximate range",
  "Источники": "Sources",
  "Тепловая карта: синтетические демо-точки (public/data/poaching-demo.json), не статистика МВД или «Охотзоопрома».":
    "Heat map: synthetic demo points (public/data/poaching-demo.json), not police or Okhotzooprom statistics.",
  "Тепловая карта: тревоги датчиков QORGAU, принятые по Wi-Fi.": "Heat map: QORGAU sensor alerts received over Wi-Fi.",
  "Вес события = уверенность × тип (выстрел 1,0 · бензопила 0,8 · двигатель 0,5) × давность (старше 30 дней — меньше).":
    "Event weight = confidence × type (gunshot 1.0 · chainsaw 0.8 · engine 0.5) × age (older than 30 days counts less).",
  "Координаты огрублены до сетки ~1 км, пересечение — до ~10 км; на крупном масштабе оба слоя скрыты.":
    "Coordinates are snapped to a ~1 km grid, the overlap to ~10 km; both layers are hidden when zoomed in.",
  "Ареалы: приблизительные контуры, нарисованы по IUCN Red List, GBIF и границам ООПТ;":
    "Ranges: approximate outlines drawn from the IUCN Red List, GBIF and protected-area boundaries;",
  "Точки встреч животных и гнёзда не показываются — это помогло бы браконьерам.":
    "Animal sightings and nest sites are never shown — they would help poachers.",

  // Range and overlap popups
  "Приблизительный ареал": "Approximate range",
  "Статус в РК": "Status in Kazakhstan",
  "Численность в РК": "Population in Kazakhstan",
  "Главная угроза": "Main threat",
  "Контур — упрощённая схема по IUCN, GBIF и границам ООПТ.": "The outline is a simplified sketch from IUCN, GBIF and protected-area boundaries.",
  "Также здесь:": "Also here:",
  "Высокая активность в ареале": "High activity inside a range",
  "Ячейка ~10 км, где сигналы браконьерства совпадают с ареалом:": "A ~10 km cell where poaching signals fall inside the range of:",
  "Суммарный вес событий: {w}": "Total event weight: {w}",
  "по демо-данным": "from demo data",

  // IUCN categories
  "вызывающие наименьшие опасения": "Least Concern",
  "близкие к уязвимому положению": "Near Threatened",
  "уязвимый": "Vulnerable",
  "вымирающий": "Endangered",
  "на грани исчезновения": "Critically Endangered",
};
