import { call } from "./call";

/** Удаленный веб-клиент, подключенный сейчас (для индикатора на хосте). */
export interface RemoteClientInfo {
  clientId: string;
  ip: string;
  userAgent: string;
  connectedAtMs: number;
}

/** Текущий список удаленных клиентов онлайн. */
export function remoteClients(): Promise<RemoteClientInfo[]> {
  return call<RemoteClientInfo[]>("remote_clients");
}
