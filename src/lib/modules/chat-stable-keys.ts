import { inject, provide, type ComputedRef, type InjectionKey } from "vue";

type MessageIndexLookup = ComputedRef<Map<string, number>>;

const messageIndexKey: InjectionKey<MessageIndexLookup> = Symbol("chat-message-index");

/** MessageList отдает карту: id сообщения -> его позиция в ленте вкладки. */
export function provideMessageIndexLookup(lookup: MessageIndexLookup): void {
  provide(messageIndexKey, lookup);
}

/**
 * Стабильный ключ раскрытия: позиция сообщения в ленте не меняется после
 * перезагрузки окна, хотя id сообщений истории становятся другими.
 */
export function useStableMessageKeys(): (prefix: string, messageId: string | undefined) => string {
  const lookup = inject(messageIndexKey, null);
  return (prefix, messageId) => {
    if (!messageId) return `${prefix}-unknown`;
    const index = lookup?.value.get(messageId);
    return index === undefined ? `${prefix}-${messageId}` : `${prefix}-#${index}`;
  };
}
