/**
 * Сценарий для выставки без железа: строки, которые напечатал бы приёмник
 * (firmware/lora_receiver) с включённым демо-фильтром «QRG-001 за 10 км».
 * Они идут через тот же разбор (handleSerialLine) и те же обработчики, что и
 * настоящий порт, — симуляция не обходит ни одной проверки.
 */
export interface SimulationStep {
  /** От начала сценария. */
  atMs: number;
  line: string;
}

const NO_FIX = "0.000000,0.000000";

let runs = 0;

/**
 * 1. Маяк QRG-002 — напрямую.
 * 2. Маяк QRG-001 — прямая попытка отброшена, копия через QRG-002 дошла.
 * 3. Выстрел у QRG-001 — то же самое: напрямую нет связи, через QRG-002 есть.
 * 4. Бензопила у QRG-002 — напрямую.
 *
 * Номера пакетов (seq) каждый запуск свои: иначе повторный прогон в пределах
 * двух минут схлопнулся бы с прошлым как дубль.
 */
export function simulationScript(now = Date.now()): SimulationStep[] {
  runs += 1;
  const s1 = (Math.floor(now / 1000) % 40_000) * 4 + runs * 2;
  const s2 = s1 + 7;
  return [
    { atMs: 0, line: `{"raw":"B,2,${s2},${NO_FIX},86,2,","rssi":-74,"snr":9.25}` },
    { atMs: 1400, line: `{"rx":"blocked","raw":"B,1,${s1},${NO_FIX},71,2,","rssi":-61,"snr":9.5}` },
    { atMs: 1850, line: `{"raw":"B,1,${s1},${NO_FIX},71,1,2:-97","rssi":-75,"snr":8.75}` },
    { atMs: 5200, line: `{"rx":"blocked","raw":"Q,1,${s1 + 1},gunshot,91,${NO_FIX},2,","rssi":-60,"snr":9.75}` },
    { atMs: 5650, line: `{"raw":"Q,1,${s1 + 1},gunshot,91,${NO_FIX},1,2:-96","rssi":-76,"snr":8.5}` },
    { atMs: 9600, line: `{"raw":"Q,2,${s2 + 1},chainsaw,84,${NO_FIX},2,","rssi":-73,"snr":9}` },
  ];
}
