// Mapy terenów jako pliki graficzne: <MAPS_DIR>/<nazwa zboru>/<numer>.<rozszerzenie>.
// Znak „/” z numeru zastępuje w nazwie „_”: teren Z001/4 → Z001_4.jpg.
import { randomUUID } from "node:crypto";
import { mkdir, readdir, rename, rm, rmdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Logger } from "pino";
import { mapImageBaseName } from "../shared";
import { badRequest } from "../utils/errors";
import { slugify } from "./congregation";

// Gdy teren ma kilka plików, liczy się najnowszy. Bez SVG (może zawierać skrypty).
const EXTENSIONS = [".jpg", ".jpeg", ".png", ".webp", ".gif"];

export interface MapImage {
  /** Folder zboru i nazwa pliku osobno – do res.sendFile z opcją root. */
  dir: string;
  file: string;
  /** Zmienia się po podmianie pliku, żeby przeglądarka nie pokazała starej mapy. */
  version: string;
}

/** Format rozpoznany po zawartości, nie po nazwie ani nagłówku. */
function imageExtension(data: Buffer): string | null {
  const ascii = (from: number, to: number) => data.toString("latin1", from, to);
  if (data.length < 16) return null;
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return ".jpg";
  if (data[0] === 0x89 && ascii(1, 8) === "PNG\r\n\u001a\n") return ".png";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return ".webp";
  if (["GIF87a", "GIF89a"].includes(ascii(0, 6))) return ".gif";
  return null;
}

async function listDir(dir: string): Promise<string[]> {
  try {
    return await readdir(dir);
  } catch (e) {
    if (["ENOENT", "ENOTDIR"].includes((e as NodeJS.ErrnoException).code ?? "")) return [];
    throw e;
  }
}

const normalized = (s: string) => s.normalize("NFC").trim().toLowerCase();

/** Nazwa folderu zboru; gdy nazwa zboru nie nadaje się na folder (np. zawiera „/”) – skrót. */
export function congregationFolderName(name: string): string {
  const n = name.normalize("NFC").trim();
  return /[<>:"/\\|?*\u0000-\u001f]|^\.|\.$/.test(n) ? slugify(n) : n;
}

export class MapImageStore {
  constructor(
    private readonly mapsDir: string,
    private readonly logger?: Logger,
  ) {}

  /**
   * Tworzy foldery zborów, których jeszcze nie ma. Błąd dysku trafia tylko do logów:
   * mapy nie mogą zablokować startu ani zapisu zboru.
   */
  async ensureFolders(names: string[]): Promise<void> {
    for (const name of names) {
      try {
        if (!(await this.congregationDir(name))) {
          await mkdir(path.join(this.mapsDir, congregationFolderName(name)), { recursive: true });
        }
      } catch (err) {
        this.logger?.error({ err, congregation: name }, "Nie udało się utworzyć folderu map");
      }
    }
  }

  /** Po zmianie nazwy zboru przenosi jego folder. Nigdy nie nadpisuje folderu z plikami. */
  async renameFolder(oldName: string, newName: string): Promise<void> {
    try {
      const from = await this.congregationDir(oldName);
      if (!from) return await this.ensureFolders([newName]);
      const existing = await this.congregationDir(newName);
      if (existing && existing !== from) await rmdir(existing); // tylko pusty, inaczej błąd
      await rename(from, path.join(this.mapsDir, congregationFolderName(newName)));
    } catch (err) {
      this.logger?.error({ err, oldName, newName }, "Nie udało się zmienić nazwy folderu map");
    }
  }

  /** Folder nazwany jak zbór („Kielce-Północ”) albo bez polskich znaków („kielce-polnoc”). */
  private async congregationDir(name: string): Promise<string | null> {
    const folders = await listDir(this.mapsDir);
    const folder =
      folders.find((f) => normalized(f) === normalized(name)) ?? folders.find((f) => normalized(f) === slugify(name));
    return folder ? path.join(this.mapsDir, folder) : null;
  }

  /** Pliki terenu, najnowszy pierwszy. Wielkość liter w nazwie nie ma znaczenia (także na Linuksie). */
  private async candidates(congregationName: string, number: string): Promise<{ dir: string; file: string; mtimeMs: number }[]> {
    const dir = await this.congregationDir(congregationName);
    if (!dir) return [];
    const names = EXTENSIONS.map((ext) => mapImageBaseName(number).toLowerCase() + ext);
    const found = [];
    for (const file of await listDir(dir)) {
      if (!names.includes(file.toLowerCase())) continue;
      const info = await stat(path.join(dir, file)).catch(() => null);
      if (info?.isFile()) found.push({ dir, file, mtimeMs: info.mtimeMs });
    }
    return found.sort((x, y) => y.mtimeMs - x.mtimeMs);
  }

  async find(congregationName: string, number: string): Promise<MapImage | null> {
    const [image] = await this.candidates(congregationName, number);
    return image ? { dir: image.dir, file: image.file, version: Math.trunc(image.mtimeMs).toString(36) } : null;
  }

  /** Zapisuje mapę terenu; dotychczasowy plik trafia do podfolderu „poprzednie”. */
  async save(congregationName: string, number: string, data: Buffer): Promise<{ file: string; previous: string | null }> {
    const ext = imageExtension(data);
    if (!ext) throw badRequest("INVALID_MAP_IMAGE", "To nie jest obraz JPG, PNG, WEBP ani GIF");
    const dir =
      (await this.congregationDir(congregationName)) ?? path.join(this.mapsDir, congregationFolderName(congregationName));
    await mkdir(dir, { recursive: true });
    // Najpierw plik tymczasowy: przerwany zapis nie psuje dotychczasowej mapy.
    const temp = path.join(dir, `.${randomUUID()}.tmp`);
    try {
      await writeFile(temp, data);
      const previous = await this.remove(congregationName, number);
      const file = mapImageBaseName(number) + ext;
      await rename(temp, path.join(dir, file));
      return { file, previous };
    } catch (err) {
      await rm(temp, { force: true }).catch(() => undefined);
      throw err;
    }
  }

  /** Przenosi pliki mapy terenu do „poprzednie”, skąd można je ręcznie przywrócić. */
  async remove(congregationName: string, number: string): Promise<string | null> {
    const files = await this.candidates(congregationName, number);
    for (const { dir, file } of files) {
      const archive = path.join(dir, "poprzednie");
      await mkdir(archive, { recursive: true });
      const { name, ext } = path.parse(file);
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      await rename(path.join(dir, file), path.join(archive, `${name}_${stamp}${ext}`));
    }
    return files[0]?.file ?? null;
  }

  /** Adres obrazu (endpoint API) albo null, gdy teren nie ma pliku. */
  async url(congregationName: string, number: string, endpoint: string): Promise<string | null> {
    const image = await this.find(congregationName, number);
    return image ? `/api/v1${endpoint}?v=${image.version}` : null;
  }
}
