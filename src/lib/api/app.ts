import { call } from "./call";

/** Версия приложения из Cargo.toml: работает и в окне, и в браузере. */
export function appVersion(): Promise<string> {
  return call<string>("app_version");
}
