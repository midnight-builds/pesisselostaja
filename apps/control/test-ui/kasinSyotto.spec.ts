/** Raakalähetys ottelulle, jota ei ole tulospalvelussa. */
import { expect, horizontalOverflow, shot, test } from "./support/harness";
import * as fixture from "./support/state";

test("käsin syötetty ottelu: tarkistus ennen luontia, ja lähetys jää näkyviin", async ({ page, api, openApp }, info) => {
  api.authHealth = fixture.authHealthConnected();
  await openApp(fixture.liveState({ job: null, health: "idle", headline: "Ei aktiivista lähetystä" }));
  const card = page.getByTestId("manual-card");
  await card.getByRole("button", { name: "Syötä ottelu käsin" }).click();
  await card.getByLabel("Kotijoukkue").fill("Ketut");
  await card.getByLabel("Vierasjoukkue").fill("Sudet DT");
  await card.getByLabel("Päivä").fill("2027-01-02");
  await card.getByLabel("Alkaa klo").fill("17:00");
  await card.getByLabel("Paikka").fill("Kuvitteela");
  await card.getByLabel("Soittolista").selectOption("PLdee");
  await shot(page, info, "lomake");
  expect(await horizontalOverflow(page)).toEqual([]);

  await card.getByRole("button", { name: "Tarkista tiedot" }).click();
  await expect(card.getByText(fixture.manualPreview().title)).toBeVisible();
  // Tarkistus ei luo mitään.
  expect(api.called("POST", "/api/manual-broadcasts")).toBe(false);
  await shot(page, info, "esikatselu");

  await card.getByRole("button", { name: "Luo lähetys YouTubeen" }).click();
  await expect(card.getByTestId("manual-item")).toContainText("watch?v=KASIN");
  const [call] = api.calledWith("POST", "/api/manual-broadcasts");
  expect(call.body).toMatchObject({ away: "Sudet DT", date: "2027-01-02", time: "17:00", playlistId: "PLdee" });
  // Ei työtä: muuten ajastin käynnistäisi relayn ottelulle ilman tapahtumia.
  expect(api.called("POST", "/api/jobs")).toBe(false);
  await shot(page, info, "luotu");
  expect(await horizontalOverflow(page)).toEqual([]);
});
