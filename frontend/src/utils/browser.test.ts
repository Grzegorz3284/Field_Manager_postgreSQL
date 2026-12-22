import { afterEach, describe, expect, it, vi } from "vitest";
import { copyToClipboard, randomUuid } from "./browser";

afterEach(() => vi.unstubAllGlobals());

describe("strona bez HTTPS", () => {
  it("generuje poprawny UUID v4 bez crypto.randomUUID", () => {
    const real = globalThis.crypto;
    vi.stubGlobal("crypto", { getRandomValues: (a: Uint8Array<ArrayBuffer>) => real.getRandomValues(a) });
    const id = randomUuid();
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(randomUuid()).not.toBe(id);
  });

  it("kopiuje przez execCommand, a niepowodzenie zgłasza błędem", async () => {
    vi.stubGlobal("navigator", {});
    const exec = vi.fn(() => true);
    document.execCommand = exec;
    await copyToClipboard("tekst");
    expect(exec).toHaveBeenCalledWith("copy");
    expect(document.querySelector("textarea")).toBeNull();
    exec.mockReturnValue(false);
    await expect(copyToClipboard("tekst")).rejects.toThrow();
  });
});
