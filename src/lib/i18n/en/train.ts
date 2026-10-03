/** English text for teaching the site your own sounds. */
export const TRAIN: Record<string, string> = {
  "Обучить сайт на ваших звуках": "Teach the site your sounds",
  "работает ваше обучение": "your training is on",
  "обучение выключено": "training is off",
  "Нейросеть уже умеет отличать человека, собаку и шум. Если записать примеры с вашего микрофона, сайт подстроится под него и вашу комнату. Всё считается в браузере, звук нигде не сохраняется — только числа.":
    "The network can already tell a person, a dog and noise apart. If you record examples from your microphone, the site adapts to it and to your room. Everything is computed in the browser and no sound is stored, only numbers.",
  "Говорите, читайте вслух, включите видео с разговором. Разными голосами и на разном расстоянии.":
    "Talk, read aloud, play a video with people talking. Different voices and different distances.",
  "Включите лай собаки (видео, динамик). Лучше разные собаки и разная громкость.":
    "Play a dog barking (a video, a speaker). Different dogs and different volumes work best.",
  "Всё остальное: вентилятор, клавиатура, шаги, музыка, дождь, шум улицы, телевизор без речи.":
    "Everything else: a fan, the keyboard, footsteps, music, rain, street noise, a TV without speech.",
  "● Записать {n} с": "● Record {n} s",
  "Нужно хотя бы 20 записей": "At least 20 recordings are needed",
  "Обучаю…": "Training…",
  "Обучить": "Train",
  "Скачать данные": "Download data",
  "Стереть всё": "Erase all",
  "Использовать моё обучение": "Use my training",
  "Записей: {n}. Хватит по 15–30 секунд на звук, но чем разнообразнее, тем лучше.":
    "Recordings: {n}. 15–30 seconds per sound is enough, but the more varied the better.",
  "Сначала включите «Микрофон ноутбука» и дождитесь, пока загрузится нейросеть.":
    "First turn on the laptop microphone and wait for the neural network to load.",
  "Нет записей для: {names}. Запишите эти звуки.": "No recordings for: {names}. Record these sounds.",
  "Необязательно: пение и крики птиц (видео, динамик). Тревоги не будет, сайт просто назовёт их.":
    "Optional: bird song and calls (a video, a speaker). There is no alarm, the site just names them.",
  "Проверить честно пока нельзя: запишите каждый звук минимум дважды, в разное время. Обучение всё равно выполнено на всех записях.":
    "An honest check is not possible yet: record each sound at least twice, at different times. The training was still done on all the recordings.",
  "Готово: обучено на {n} отрезках.": "Done: trained on {n} segments.",
  "Проверка на записях, которых сайт при обучении не видел ({n} отрезков):":
    "Check on recordings the site did not see during training ({n} segments):",
  "Было": "Before",
  "Стало": "After",
  "«Было» — как сайт определяет без вашего обучения, «Стало» — ваше обучение. Если «Стало» не лучше, выключите переключатель выше.":
    "“Before” is how the site recognises without your training, “After” is your training. If “After” is not better, turn the switch above off.",
  "Проверить нельзя, поэтому обучение выключено. Запишите каждый звук ещё раз и обучите снова.":
    "A check is not possible, so the training is off. Record each sound once more and train again.",
  "Записей мало: меньше {n} отрезков у «{names}». Обучение выключено, чтобы не ухудшить определение. Запишите ещё.":
    "Too few recordings: fewer than {n} segments for “{names}”. The training is off so it does not make detection worse. Record more.",
  "Ваше обучение не хуже готовых порогов и в среднем лучше — оно включено.":
    "Your training is no worse than the built-in thresholds and better on average, so it is on.",
  "Ваше обучение пока хуже готовых порогов — оно выключено. Запишите больше разных звуков (особенно «шум») и обучите ещё раз.":
    "Your training is still worse than the built-in thresholds, so it is off. Record more varied sounds (especially noise) and train again.",
  "Ваше обучение: «{label}» ({pct}%)": "Your training: “{label}” ({pct}%)",
};
