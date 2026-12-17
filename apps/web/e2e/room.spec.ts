import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { Table } from "./table";

test("serves the three app paths and nothing else", async ({ request }) => {
  expect((await request.get("/nope")).status()).toBe(404);
  expect((await request.get("/api/rooms")).status()).toBe(404);
  const join = await request.get("/join/2345");
  expect(join.status()).toBe(200);
  expect(await join.text()).toContain("<title>Split the G</title>");
});

test("names the three modes and targets before a room exists", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Create a room" }).click();
  await page.getByText("Room settings").click();
  await page.getByLabel("Payout").selectOption("loser_buys_round");
  await expect(page.getByText("Loser buys the round at 5 pts a person.")).toBeVisible();
  await page.getByLabel("Payout").selectOption("side_bets");
  await expect(page.getByText("Side bets only, with no common ante.")).toBeVisible();
  await page.getByLabel("Payout").selectOption("winner_takes_pot");
  await page.getByLabel("Target").selectOption("bottom_of_harp");
  await expect(page.getByText("Bottom of the harp.")).toBeVisible();
  await page.getByLabel("Target").selectOption("top_of_guinness");
  await expect(page.getByText("Top of GUINNESS.")).toBeVisible();
  await page.getByLabel("Target").selectOption("g_crossbar");
  await expect(page.getByRole("dialog").getByText("Through the G.")).toBeVisible();
});

test("offers both entry points on small phones and recovers from a missing room", async ({ browser }) => {
  const table = new Table();
  const { page, context } = await seat(browser, table);
  await page.setViewportSize({ width: 320, height: 568 });
  await expect(page.getByRole("button", { name: "Create a room" })).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("button", { name: "Join a room" })).toBeInViewport({ ratio: 1 });
  await page.getByRole("button", { name: "How to play" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByRole("button", { name: "Got it" })).toBeInViewport({ ratio: 1 });
  await page.getByRole("button", { name: "Got it" }).click();
  await page.getByRole("button", { name: "Join a room" }).click();
  await page.getByLabel("Room code").fill("1");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("alert")).toContainText("four characters");
  await page.getByLabel("Room code").fill("2345");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("alert")).toContainText("isn't available");
  await expect(page.getByText("Checking the room…")).toHaveCount(0);

  const host = await seat(browser, table);
  await host.page.getByRole("button", { name: "Create a room" }).click();
  await host.page.getByLabel("Nickname").fill("Ada");
  await host.page.getByRole("button", { name: "Create room" }).click();
  await expect(host.page.getByTestId("room-code")).toBeVisible();
  await page.getByRole("button", { name: "Check again" }).click();
  await expect(page.getByText("Wager unit: pts")).toBeVisible();
  await expect(page.getByRole("button", { name: "Shamrock" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Star" }).click();
  await join(page, "Bee");
  await expect(page.getByLabel("Players", { exact: true })).toContainText("⭐");
  await page.getByRole("button", { name: "Home" }).click();
  await page.getByRole("button", { name: "Return to room 2345" }).click();
  await expect(page.getByText("Bee")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await context.close();
  await host.context.close();
});

test("keeps room edits through a join and supports individually revealed scores", async ({ browser }) => {
  const table = new Table();
  const host = await seat(browser, table);
  const page = host.page;
  await page.getByRole("button", { name: "Create a room" }).click();
  await page.getByLabel("Nickname").fill("Ada");
  await page.getByText("Room settings").click();
  await page.getByLabel("Pot unit").selectOption("currency");
  await page.getByLabel("Symbol").selectOption("€");
  await page.getByLabel("Amount").fill("5.25");
  await page.getByLabel("Drink window").fill("12");
  await page.getByRole("button", { name: "Create room" }).click();
  await expect(page.getByRole("alert")).toContainText("60 to 600");
  await page.getByLabel("Drink window").fill("120");
  await page.getByLabel("Reveal scores together").uncheck();
  await page.getByRole("button", { name: "Create room" }).click();
  await expect(page.getByText("€5.25 each")).toBeVisible();
  await expect(page.getByRole("button", { name: "Start round" })).toBeDisabled();
  await page.getByRole("button", { name: "Enlarge QR code" }).click();
  await page.getByRole("button", { name: "Shrink QR code" }).click();
  await page.getByText("Room settings").click();
  await page.getByLabel("Amount").fill("10.00");
  const guest = await seat(browser, table, "/join/2345");
  await join(guest.page, "Bea");
  await expect(page.getByRole("button", { name: "Start round" })).toBeEnabled();
  await expect(page.getByLabel("Amount")).toHaveValue("10.00");
  await page.getByLabel("Amount").fill("5.25");
  await page.getByText("Room settings").click();
  await page.getByRole("button", { name: "Remove Bea" }).click();
  await page.getByRole("button", { name: "Keep" }).click();
  await page.getByRole("button", { name: "Start round" }).click();
  await page.getByRole("button", { name: "Open camera" }).click();
  const guide = page.locator(".guide-frame");
  await expect(guide).toBeVisible();
  expect(await guide.evaluate((el) => el.clientHeight > el.clientWidth)).toBe(true);
  await expect(page.getByRole("button", { name: "Check phone tilt" })).toBeVisible();
  await page.getByRole("button", { name: "Close camera" }).click();
  await expect(page.locator("video")).toHaveJSProperty("srcObject", null);
  for (const seat of [host, guest]) {
    await snap(seat.page, "Full pint check");
    await seat.page.getByRole("button", { name: "Lock wager" }).click();
  }
  await page.getByRole("button", { name: "Sláinte" }).click();
  await snap(page, "Photograph the split");
  await expect(guest.page.getByRole("timer")).toBeVisible();
  await expect(guest.page.getByText("Closest split so far")).toBeVisible();
  await expect(guest.page.getByText("Waiting", { exact: true })).toBeVisible();
  await guest.context.close();
  await host.context.close();
});

test("plays a round from invite through settle without keeping a photo", async ({ browser }) => {
  const table = new Table();
  const host = await seat(browser, table);
  const bea = await seat(browser, table);
  const cal = await seat(browser, table);

  await host.page.getByRole("button", { name: "Create a room" }).click();
  await host.page.getByLabel("Nickname").fill("Ada");
  await host.page.getByRole("button", { name: "Create room" }).click();
  await expect(host.page.getByTestId("room-code")).toHaveText("2345");
  await expect(host.page.getByTestId("invite-url")).toHaveText("http://127.0.0.1:4173/join/2345");
  expect(await host.page.getByTestId("invite-url").innerText()).not.toContain("token");

  await bea.page.goto("/join/2345");
  await join(bea.page, "Bea");
  await bea.page.reload();
  await expect(bea.page.getByText("Bea")).toBeVisible();
  await cal.page.goto("/join/2345");
  await join(cal.page, "Cal");
  await expect(host.page.getByRole("button", { name: "Start round" })).toBeEnabled();
  await host.page.getByRole("button", { name: "Start round" }).click();
  await expect(host.page.getByRole("heading", { name: "Before the pint" })).toBeVisible();
  await expect(host.page.getByText("Pot 0 pts")).toHaveCount(0);

  table.dropNextBeforeAck = true;
  await snap(host.page, "Full pint check");
  await expect(host.page.getByRole("button", { name: "Lock wager" })).toBeVisible();
  await snap(bea.page, "Full pint check");
  await snap(cal.page, "Full pint check");
  await host.page.getByRole("button", { name: "Lock wager" }).click();
  await bea.page.getByRole("button", { name: "Lock wager" }).click();
  await cal.page.getByRole("button", { name: "Lock wager" }).click();
  await expect(host.page.getByText("Pot 15 pts")).toBeVisible();
  await expect(host.page.getByRole("button", { name: "Sláinte" })).toBeEnabled();
  await host.page.getByRole("button", { name: "Sláinte" }).click();
  await expect(host.page.getByRole("heading", { name: "Drinking" })).toBeVisible();

  const dee = await seat(browser, table, "/join/2345");
  await join(dee.page, "Dee");
  await expect(dee.page.getByText("You're watching this round.")).toBeVisible();

  await snap(host.page, "Photograph the split");
  await expect(host.page.getByRole("heading", { name: "Waiting on photos" })).toBeVisible();
  await expect(host.page.getByRole("region", { name: "Scores" })).toContainText("Photo sent");
  await expect(host.page.getByRole("region", { name: "Scores" })).not.toContainText(/Closest split|\d+\.\d+/);
  await snap(bea.page, "Photograph the split");
  await snap(cal.page, "Photograph the split");
  const adjust = host.page.getByRole("button", { name: /Adjust the line/ });
  await expect(adjust).toHaveAttribute("aria-expanded", "false");
  await expect(host.page.getByRole("heading", { name: "Ready to settle?" })).toBeVisible();
  await adjust.click();
  await expect(host.page.getByLabel("Your pint with the measured line")).toBeVisible();

  await host.page.evaluate(() => {
    Object.defineProperty(Document.prototype, "visibilityState", { configurable: true, get: () => "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(host.page.getByLabel("Your pint with the measured line")).toHaveCount(0);
  await adjust.click();
  await expect(host.page.getByText("Photo unavailable — compare the pint at the table.")).toBeVisible();
  await host.page.getByRole("button", { name: "Move line up" }).click();
  await host.page.getByRole("button", { name: "Propose adjustment" }).click();
  expect(table.nudgeBodies).toHaveLength(1);
  expect(Object.keys(table.nudgeBodies[0] as object).sort()).toEqual(["nudgedLineYNorm", "proposalIndex"]);

  await bea.page.getByRole("button", { name: "Approve" }).click();
  await host.page.getByRole("checkbox", { name: "The table has seen the scores" }).check();
  await expect(host.page.getByRole("button", { name: "Settle round" })).toBeEnabled();
  await host.page.getByRole("button", { name: "Settle round" }).click();
  await expect(host.page.getByRole("heading", { name: "Who owes whom" })).toBeVisible();
  await expect(host.page.getByText("Closest split", { exact: true })).toHaveCount(1);
  await host.page.getByText("Round breakdown").click();
  await expect(host.page.getByLabel("Balances")).toContainText("10 pts");
  await expect(host.page.getByRole("button", { name: /pay|cashu/i })).toHaveCount(0);
  await expect(bea.page.getByRole("button", { name: "Leave room" })).toBeVisible();
  await bea.page.getByRole("button", { name: "Leave room" }).click();
  await expect(bea.page.getByRole("button", { name: "Create a room" })).toBeVisible();

  await expect.poll(() => host.page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    const paths: string[] = [];
    for (const key of await caches.keys()) {
      const cache = await caches.open(key);
      for (const item of await cache.keys()) paths.push(new URL(item.url).pathname);
    }
    return {
      script: registration.active?.scriptURL ?? "",
      dynamic: paths.filter((path) => /^\/(api|join|room)\//.test(path)),
      bundled: paths.includes("/fonts/fraunces.woff2") && paths.includes("/pint.svg"),
      local: localStorage.length,
    };
  })).toMatchObject({ script: expect.stringContaining("/sw.js"), local: 0, dynamic: [], bundled: true });
  const stored = await host.page.evaluate(() => ({
    session: sessionStorage.getItem("stg.seat") ?? "",
    hosts: performance.getEntriesByType("resource").map((entry) => new URL(entry.name).host),
  }));
  expect(stored.session).toContain("2345");
  expect(stored.session).not.toContain("data:image");
  expect(new Set(stored.hosts)).toEqual(new Set(["127.0.0.1:4173"]));

  await host.page.getByRole("button", { name: "Next round" }).click();
  await expect(host.page.getByRole("heading", { name: "Before the pint" })).toBeVisible();
  table.expires = true;
  await host.page.reload();
  await expect(host.page.getByText("This room has expired.")).toBeVisible();

  await host.context.close();
  await bea.context.close();
  await cal.context.close();
  await dee.context.close();
});

test("shows loser exposure and the side-bet ready label", async ({ browser }) => {
  const loser = new Table();
  const host = await seat(browser, loser);
  const guest = await seat(browser, loser);
  await host.page.getByRole("button", { name: "Create a room" }).click();
  await host.page.getByLabel("Nickname").fill("Ada");
  await host.page.getByText("Room settings").click();
  await host.page.getByLabel("Payout").selectOption("loser_buys_round");
  await host.page.getByRole("button", { name: "Create room" }).click();
  await guest.page.goto("/join/2345");
  await join(guest.page, "Bea");
  await host.page.getByRole("button", { name: "Start round" }).click();
  await expect(host.page.getByText("If you finish last in a full room, you could owe 55 pts.")).toBeVisible();
  await host.context.close();
  await guest.context.close();

  const bets = new Table();
  const banker = await seat(browser, bets);
  const player = await seat(browser, bets);
  await banker.page.getByRole("button", { name: "Create a room" }).click();
  await banker.page.getByLabel("Nickname").fill("Ada");
  await banker.page.getByText("Room settings").click();
  await banker.page.getByLabel("Payout").selectOption("side_bets");
  await banker.page.getByRole("button", { name: "Create room" }).click();
  await player.page.goto("/join/2345");
  await join(player.page, "Bea");
  await banker.page.getByRole("button", { name: "Start round" }).click();
  await snap(banker.page, "Full pint check");
  await expect(banker.page.getByRole("button", { name: "Ready to bet" })).toBeVisible();
  await banker.context.close();
  await player.context.close();
});

async function seat(browser: Browser, table: Table, path = "/"): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, permissions: ["camera"] });
  await context.route("**/api/**", (route) => table.handle(route));
  await context.routeWebSocket(/\/ws$/u, (socket) => table.connect(socket));
  const page = await context.newPage();
  await page.goto(path);
  return { context, page };
}

async function join(page: Page, name: string): Promise<void> {
  await page.getByLabel("Nickname").fill(name);
  await page.getByRole("button", { name: "Join room" }).click();
  await expect(page.getByText(`${name} · You`).or(page.getByText(name))).toBeVisible();
}

async function snap(page: Page, title: string): Promise<void> {
  const camera = page.getByRole("region", { name: title });
  await camera.getByRole("button", { name: "Open camera" }).click();
  await expect(camera.getByRole("button", { name: "Snap the pint" })).toBeInViewport({ ratio: 1 });
  await camera.getByRole("button", { name: "Snap the pint" }).click();
}
