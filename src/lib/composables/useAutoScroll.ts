import { ref } from "vue";

const STORAGE_KEY = "onto.auto-scroll";

// Автоскролл чата: общий переключатель (живет между запусками).
const autoScrollEnabled = ref(localStorage.getItem(STORAGE_KEY) !== "off");

/** Переключатель автоматической прокрутки чата за новыми сообщениями. */
export function useAutoScroll() {
  function toggle(): void {
    autoScrollEnabled.value = !autoScrollEnabled.value;
    localStorage.setItem(STORAGE_KEY, autoScrollEnabled.value ? "on" : "off");
  }
  return { autoScrollEnabled, toggle };
}

export { autoScrollEnabled };
