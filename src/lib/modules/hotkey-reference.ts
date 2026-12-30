// Справка по горячим клавишам для вкладки настроек: краткая карта тех же
// сочетаний, что ведется в STATE.md ночной смены. При добавлении хоткея
// обновлять оба места, чтобы подсказка не врала.

export interface HotkeyEntry {
  keys: string;
  action: string;
}

export interface HotkeyGroup {
  title: string;
  entries: HotkeyEntry[];
}

export const HOTKEY_GROUPS: HotkeyGroup[] = [
  {
    title: "Общие",
    entries: [
      { keys: "Ctrl+,", action: "Настройки" },
      { keys: "Ctrl+B", action: "Скрыть или показать панель сессий" },
      { keys: "Ctrl+Shift+E", action: "Фокус на панель сессий" },
      { keys: "Ctrl+I", action: "Фокус в поле ввода сообщения" },
      { keys: "Ctrl+Shift+M", action: "Следующий режим разрешений" },
      { keys: "Esc", action: "Закрыть слой или прервать ход" },
      { keys: "Ctrl+= / Ctrl+-", action: "Масштаб интерфейса" },
      { keys: "Ctrl+0", action: "Масштаб 100%" },
    ],
  },
  {
    title: "Сессии и вкладки",
    entries: [
      { keys: "Alt+Стрелки", action: "Соседняя вкладка" },
      { keys: "Стрелки, Home, End", action: "Ход по вкладкам в полосе" },
      { keys: "Ctrl+K", action: "Палитра команд" },
      { keys: "Ctrl+P", action: "Переход к сессии (в окне)" },
      { keys: "Ctrl+N", action: "Новая сессия (в окне)" },
      { keys: "Ctrl+W", action: "Закрыть вкладку (в окне)" },
      { keys: "Ctrl+Shift+T", action: "Вернуть закрытую вкладку (в окне)" },
      { keys: "Ctrl+R", action: "Перечитать историю сессии (в окне)" },
    ],
  },
  {
    title: "Поиск и экспорт",
    entries: [
      { keys: "Ctrl+F", action: "Поиск по текущей сессии" },
      { keys: "Ctrl+Shift+F", action: "Поиск по всей истории сессий" },
      { keys: "Enter / Shift+Enter", action: "Следующее или предыдущее совпадение" },
      { keys: "F3 / Shift+F3", action: "То же из любого места сессии" },
      { keys: "Esc", action: "Закрыть поиск" },
      { keys: "Ctrl+Shift+S", action: "Экспорт сессии в Markdown" },
    ],
  },
  {
    title: "Композер",
    entries: [
      { keys: "Enter", action: "Отправить сообщение" },
      { keys: "Shift+Enter", action: "Новая строка" },
      { keys: "Стрелки вверх и вниз", action: "История отправленных реплик" },
      { keys: "@", action: "Подсказки файлов" },
      { keys: "/", action: "Слеш-команды" },
      { keys: "! в начале", action: "Shell-команда в каталоге сессии" },
      { keys: "Ctrl+Shift+Space", action: "Голосовая запись: нажатие или удержание (push-to-talk)" },
      { keys: "Esc во время записи", action: "Остановить голосовую запись" },
    ],
  },
  {
    title: "Сайдбар",
    entries: [
      { keys: "Стрелки, Home, End", action: "Ход по папкам и сессиям" },
      { keys: "Вправо / Влево", action: "Раскрыть папку или вернуться к ней" },
      { keys: "Enter", action: "Открыть сессию" },
      { keys: "Esc / Enter в фильтре", action: "Очистить запрос или открыть находку" },
      { keys: "F2", action: "Переименовать сессию" },
      { keys: "Delete", action: "Удалить сессию с диска" },
    ],
  },
  {
    title: "Лента и файлы",
    entries: [
      { keys: "Стрелки, Home, End", action: "Ход по файлам блока" },
      { keys: "Space", action: "Выбрать файл" },
      { keys: "Shift+стрелки", action: "Выделить диапазон файлов" },
      { keys: "Enter", action: "Открыть файл" },
      { keys: "Ctrl+C", action: "Копировать пути выбранных файлов" },
      { keys: "Esc", action: "Снять выделение файлов" },
      { keys: "Стрелки на мини-карте", action: "Ходы с превью, Enter - перейти" },
    ],
  },
  {
    title: "Просмотрщики",
    entries: [
      { keys: "+ / -", action: "Масштаб изображения или диаграммы" },
      { keys: "0", action: "Сброс масштаба" },
      { keys: "← / →", action: "Предыдущее или следующее изображение" },
      { keys: "Esc", action: "Закрыть просмотр" },
    ],
  },
];
