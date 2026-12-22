// T8: główne ścieżki w przeglądarce (dane z seeda – zbór „Zbór Centrum”).
import { expect, test, type Page } from "@playwright/test";

const PASSWORD = "dev-haslo-12345";

const nav = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "Nawigacja główna" }).getByRole("link", { name, exact: true });

async function login(page: Page, login: string, password = PASSWORD) {
  await page.goto("/login");
  await page.getByLabel("Login").fill(login);
  await page.getByLabel("Hasło").fill(password);
  await page.getByRole("button", { name: "Zaloguj" }).click();
}

test("przydział terenu i cofnięcie z powiadomienia", async ({ page }) => {
  await login(page, "pomocnik");
  await expect(page.getByRole("heading", { name: "Przydział terenu" })).toBeVisible();
  await page.getByLabel("Głosiciel", { exact: true }).selectOption({ label: "Anna Nowak (2 ter.)" });
  const firstCard = page.locator("article.card").first();
  const number = (await firstCard.locator(".tnum").innerText()).trim();
  await firstCard.getByRole("button", { name: "Przydziel" }).click();
  const toast = page.getByRole("status").filter({ hasText: `Teren ${number} przydzielony` });
  await expect(toast).toBeVisible();
  await expect(page.getByLabel("Głosiciel", { exact: true })).toHaveValue(/.+/);
  await expect(page.locator("article.card .tnum", { hasText: new RegExp(`^${number}$`) })).toHaveCount(0);

  await toast.getByRole("button", { name: "Cofnij" }).click();
  await expect(page.getByText("Operacja cofnięta.")).toBeVisible();
  await expect(page.locator("article.card .tnum", { hasText: new RegExp(`^${number}$`) })).toHaveCount(1);
});

test("zwrot terenu i cofnięcie go w dzienniku z podaniem powodu", async ({ page }) => {
  await login(page, "pomocnik");
  await nav(page, "Zwrot").click();
  await expect(page.getByRole("heading", { name: "Zwrot terenu" })).toBeVisible();
  const card = page.locator("article.card").first();
  const number = (await card.locator(".tnum").innerText()).trim();
  await card.getByRole("button", { name: "Zwróć" }).click();
  await expect(page.getByText(`Teren ${number} zwrócony`)).toBeVisible();

  await nav(page, "Dziennik zmian").click();
  const row = page.getByRole("row").filter({ hasText: "Zwrot terenu" }).first();
  await row.getByRole("button", { name: "Cofnij" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "Cofnij operację" })).toBeDisabled();
  await dialog.getByLabel("Powód").fill("Test E2E – omyłkowy zwrot");
  await dialog.getByRole("button", { name: "Cofnij operację" }).click();
  await expect(page.getByRole("row").filter({ hasText: "Ponowne otwarcie przydziału" }).first()).toContainText("Test E2E");
});

test("admin tworzy konto, nowa osoba musi ustawić własne hasło", async ({ page, browser }) => {
  await login(page, "admin");
  await nav(page, "Głosiciele").click();
  await page.getByRole("link", { name: "Dodaj głosiciela" }).click();
  const loginName = `e2e.${Date.now()}`;
  await page.getByLabel("Imię i nazwisko").fill("Ewa Testowa");
  await page.getByLabel("Login").fill(loginName);
  await page.getByRole("button", { name: "Zapisz" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Konto utworzone");
  const temp = (await dialog.locator(".mono").innerText()).trim();
  expect(temp).toHaveLength(16);

  const ctx = await browser.newContext();
  const p2 = await ctx.newPage();
  await login(p2, loginName, temp);
  await expect(p2.getByRole("heading", { name: "Ustaw własne hasło" })).toBeVisible();
  await p2.getByLabel("Obecne hasło").fill(temp);
  await p2.getByLabel("Nowe hasło", { exact: true }).fill("Zielony rower jedzie do lasu");
  await p2.getByLabel("Powtórz nowe hasło").fill("Zielony rower jedzie do lasu");
  await p2.getByRole("button", { name: "Zmień hasło" }).click();
  await expect(p2.getByRole("heading", { name: "Moje tereny" })).toBeVisible();
  await ctx.close();
});

test("głosiciel widzi tylko swoje tereny i nie ma dostępu do list zboru", async ({ page }) => {
  await login(page, "jan");
  await expect(page.getByRole("heading", { name: "Moje tereny" })).toBeVisible();
  await expect(page.locator("article.card").first()).toBeVisible();
  await expect(nav(page, "Tereny")).toHaveCount(0);
  await expect(nav(page, "Moje tereny")).toHaveCount(1);
  const url = page.url().replace(/\/my$/, "/territories");
  await page.goto(url);
  await expect(page.getByRole("alert")).toContainText("Brak uprawnień");
});

test("błędne hasło pokazuje komunikat bez zdradzania, czy login istnieje", async ({ page }) => {
  await login(page, "jan", "zle-haslo");
  await expect(page.getByRole("alert")).toHaveText("Nieprawidłowy login lub hasło");
  await login(page, "nie-ma-takiego", "zle-haslo");
  await expect(page.getByRole("alert")).toHaveText("Nieprawidłowy login lub hasło");
});

test("publiczny podgląd terenu działa bez logowania (stary adres)", async ({ page }) => {
  await page.goto(`/public/terrain/${encodeURIComponent("Zbór Centrum")}/101`);
  await expect(page.getByRole("heading", { name: "101" })).toBeVisible();
  await expect(page.locator("iframe.map")).toHaveCount(1);
});

test("widok mobilny: dolna nawigacja zamiast bocznej @mobile", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, "pomocnik");
  await expect(page.getByRole("navigation", { name: "Nawigacja (telefon)" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Nawigacja główna" })).toBeHidden();
});

test("administrator wgrywa i usuwa plik mapy", async ({ page }, testInfo) => {
  await login(page, "admin");
  await nav(page, "Tereny").click();
  await page.getByRole("link", { name: /101/ }).first().click();
  await expect(page.getByRole("heading", { name: "Mapa", exact: true })).toBeVisible();
  const png = await page.screenshot();
  await page.getByLabel("Plik mapy", { exact: true }).setInputFiles({ name: "dowolna nazwa.png", mimeType: "image/png", buffer: png });
  await expect(page.getByText("Mapa zapisana.")).toBeVisible();
  const image = page.getByRole("img", { name: "Mapa terenu 101" });
  await expect(image).toBeVisible();
  expect(await image.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
  await page.screenshot({ path: testInfo.outputPath("mapa.png"), fullPage: true });

  await page.getByRole("button", { name: "Usuń plik mapy" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Usuń", exact: true }).click();
  await expect(page.getByText("Plik mapy usunięty.")).toBeVisible();
  await expect(image).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Wgraj plik mapy" })).toBeVisible();
});
