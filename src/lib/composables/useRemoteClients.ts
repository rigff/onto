// Кто из удаленных клиентов сейчас онлайн: начальный снимок командой и
// живые обновления событием бэкенда. Нужно только окну на хосте.

import { onBeforeUnmount, onMounted, ref } from "vue";

import { remoteClients, type RemoteClientInfo } from "../api/clients";
import { isTauri, onRemoteClients } from "../api/transport";

export function useRemoteClients() {
  const clients = ref<RemoteClientInfo[]>([]);
  let dispose: (() => void) | null = null;

  onMounted(async () => {
    if (!isTauri()) return;
    dispose = onRemoteClients((next) => {
      clients.value = next;
    });
    try {
      clients.value = await remoteClients();
    } catch {
      // Команда недоступна: индикатор просто останется пустым.
    }
  });

  onBeforeUnmount(() => {
    dispose?.();
    dispose = null;
  });

  return { clients };
}
