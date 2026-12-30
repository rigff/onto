// Контекст сессии для глубоких компонентов ленты (карточки инструментов):
// каталог сессии нужен, чтобы превратить относительный путь правки в абсолютный.

import { inject, provide, type ComputedRef, type InjectionKey } from "vue";

const SESSION_CWD: InjectionKey<ComputedRef<string>> = Symbol("onto-session-cwd");

export function provideSessionCwd(cwd: ComputedRef<string>): void {
  provide(SESSION_CWD, cwd);
}

export function useSessionCwd(): ComputedRef<string> | null {
  return inject(SESSION_CWD, null);
}
