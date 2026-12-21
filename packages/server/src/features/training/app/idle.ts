import { dlopen } from "bun:ffi";

/** Seconds since the last key or mouse input on this machine, or undefined when the system cannot say (then the user counts as present). Read at most every 2 s. */
export const idleSeconds = (() => {
  let at = 0,
    last: number | undefined;
  const read = (): number | undefined => {
    if (process.platform === "win32") {
      const u = dlopen("user32.dll", { GetLastInputInfo: { args: ["ptr"], returns: "bool" } }),
        k = dlopen("kernel32.dll", { GetTickCount: { args: [], returns: "u32" } }),
        info = new Uint32Array([8, 0]);
      if (!u.symbols.GetLastInputInfo(info)) return;
      return ((k.symbols.GetTickCount() - info[1]!) >>> 0) / 1000;
    }
    const sh = (cmd: string[]) => new TextDecoder().decode(Bun.spawnSync(cmd, { stderr: "ignore" }).stdout);
    if (process.platform === "darwin") {
      const m = sh(["ioreg", "-c", "IOHIDSystem"]).match(/"HIDIdleTime" = (\d+)/);
      return m ? +m[1]! / 1e9 : undefined;
    }
    const ms = parseInt(sh(["xprintidle"])); // X11 only; ponytail: Wayland has no portable answer
    return Number.isFinite(ms) ? ms / 1000 : undefined;
  };
  return () => {
    if (Date.now() - at > 2000) {
      at = Date.now();
      try {
        last = read();
      } catch {
        last = undefined;
      }
    }
    return last;
  };
})();
