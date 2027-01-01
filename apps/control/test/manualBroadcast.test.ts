// Raakalähetys ottelulle, jota ei ole tulospalvelussa. Vartioidaan kolmea
// asiaa: väärä kellonaika, tuplalähetys ja linkki sivulle jota ei ole.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_SHARE_TEMPLATE } from "../src/server/templates.js";

let m: typeof import("../src/server/manualBroadcast.js");
let yt: typeof import("../src/server/youtube.js");
let auth: typeof import("../src/server/googleAuth.js");

beforeAll(async () => {
  process.env.CONTROL_STATE_DIR = await mkdtemp(join(tmpdir(), "control-manual-"));
  process.env.GOOGLE_CLIENT_ID = "test-client.apps.googleusercontent.com";
  auth = await import("../src/server/googleAuth.js");
  yt = await import("../src/server/youtube.js");
  m = await import("../src/server/manualBroadcast.js");
});

const NOW = Date.parse("2027-01-01T12:00:00Z");
const body = (p: Record<string, unknown> = {}) => ({
  home: "Ketut",
  away: " Sudet  DT ",
  date: "2027-01-02",
  time: "17:00",
  venue: "Kuvitteela",
  ...p,
});
const parse = (p: Record<string, unknown> = {}) => m.parseManualRequest(body(p), NOW);

describe("syötteen tarkistus", () => {
  it("tulkitsee ajan Suomen aikana, talvella ja kesällä", () => {
    expect(parse().startsAt).toBe("2027-01-02T15:00:00.000Z");
    expect(parse({ date: "2027-07-02" }).startsAt).toBe("2027-07-02T14:00:00.000Z");
    expect(parse().away).toBe("Sudet DT");
  });

  it.each([
    [{ home: " " }, /Kotijoukkue puuttuu/],
    [{ venue: undefined }, /Paikka puuttuu/],
    [{ away: "<b>" }, /ei saa sisältää/],
    [{ home: "x".repeat(41) }, /liian pitkä/],
    [{ time: "" }, /Kellonaika puuttuu/],
    [{ date: "2027-02-30" }, /ei kelpaa/],
    [{ date: "2026-01-02" }, /menneisyydessä/],
  ])("torjuu %j", (patch, error) => {
    expect(() => parse(patch)).toThrow(error);
  });
});

describe("tekstit", () => {
  it("ei mainitse tulospalvelua eikä selostusta", () => {
    const t = m.previewManual(parse(), DEFAULT_SHARE_TEMPLATE);
    expect(t.title).toBe("Ketut - Sudet DT, 2.1.2027 Kuvitteela");
    expect(t.description).not.toMatch(/tulospalvelu|null/i);
    expect(t.shareMessage).toBe(
      "Seuraava live on klo 17:00: Ketut - Sudet DT. Alla linkit:\nYouTube: <youtube-linkki>"
    );
  });
});

describe("luonti", () => {
  const created = (videoId: string) => ({ videoId, title: "T", watchUrl: `https://www.youtube.com/watch?v=${videoId}` });
  const deps = (videoId: string) => ({
    create: vi.fn(async () => created(videoId)) as never,
    thumbnail: vi.fn(async () => ({ ok: true })) as never,
  });

  it("tallettaa lähetyksen, torjuu tuplan ja vapautuu listalta poistolla", async () => {
    const p = m.parseManualRequest(body({ date: "2099-01-02" }));
    const { broadcast } = await m.createManual(p, DEFAULT_SHARE_TEMPLATE, deps("V1"));
    expect(broadcast.shareMessage).toContain("watch?v=V1");
    expect((await m.listManual()).map((b) => b.videoId)).toEqual(["V1"]);

    const again = deps("V2");
    await expect(m.createManual(p, DEFAULT_SHARE_TEMPLATE, again)).rejects.toBeInstanceOf(m.ManualDuplicateError);
    expect(again.create).not.toHaveBeenCalled();

    await m.forgetManual("V1");
    expect(await m.listManual()).toEqual([]);
  });

  it("torjuu samanaikaisen luonnin ja avaa lukon virheen jälkeen", async () => {
    const p = m.parseManualRequest(body({ date: "2099-01-03" }));
    let fail!: (e: Error) => void;
    const slow = { ...deps("V3"), create: (() => new Promise((_, r) => (fail = r))) as never };
    const first = m.createManual(p, DEFAULT_SHARE_TEMPLATE, slow);
    await expect(m.createManual(p, DEFAULT_SHARE_TEMPLATE, deps("V4"))).rejects.toThrow(/kesken/);
    await vi.waitFor(() => expect(fail).toBeTypeOf("function"));
    fail(new Error("verkko"));
    await expect(first).rejects.toThrow("verkko");
    await expect(m.createManual(p, DEFAULT_SHARE_TEMPLATE, deps("V5"))).resolves.toBeTruthy();
  });

  it("kansikuvan virhe ei kaada luontia", async () => {
    const p = m.parseManualRequest(body({ date: "2099-01-04" }));
    const res = await m.createManual(p, DEFAULT_SHARE_TEMPLATE, {
      ...deps("V6"),
      thumbnail: (async () => ({ ok: false, error: "Pillow" })) as never,
    });
    expect(res.thumbnailError).toBe("Pillow");
  });
});

describe("createRawBroadcast", () => {
  const calls: string[] = [];
  let bindFails = false;
  const json = (status: number, b: unknown) =>
    new Response(status === 204 ? null : JSON.stringify(b), { status, headers: { "content-type": "application/json" } });

  beforeEach(async () => {
    calls.length = 0;
    bindFails = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: unknown, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        calls.push(`${method} ${new URL(url).pathname.split("/").slice(-2).join("/")}`);
        if (url.includes("/device/code"))
          return json(200, { device_code: "D", user_code: "U", verification_url: "https://x.test", expires_in: 900, interval: 5 });
        if (url.includes("oauth2.googleapis.com/token"))
          return json(200, { access_token: "a", refresh_token: "r", expires_in: 3600, scope: auth.SCOPES.join(" ") });
        if (url.includes("v3/channels")) return json(200, { items: [{ id: "UC", snippet: { title: "K" } }] });
        if (url.includes("liveBroadcasts/bind")) return bindFails ? json(400, { error: { message: "bind" } }) : json(200, {});
        if (url.includes("v3/liveBroadcasts")) return json(200, { id: "RAW-1" });
        if (url.includes("v3/liveStreams"))
          return method === "POST"
            ? json(200, { id: "S" })
            : json(200, { items: [{ id: "S", cdn: { ingestionInfo: { ingestionAddress: "rtmp://x", streamName: "k" } } }] });
        if (url.includes("v3/videos")) return method === "DELETE" ? json(204, null) : json(200, { id: "RAW-1" });
        throw new Error(`Mockkaamaton kutsu: ${url}`);
      })
    );
    await auth.startDeviceFlow();
    await auth.pollDeviceFlow();
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    await auth.disconnect();
  });

  const input = { title: "T", description: "D", localDate: "2.1.2099", localTime: "17:00", venue: "V", playlistId: null };

  it("luo tasan yhden lähetyksen", async () => {
    expect((await yt.createRawBroadcast(input)).videoId).toBe("RAW-1");
    expect(calls.filter((c) => c === "POST v3/liveBroadcasts")).toHaveLength(1);
  });

  it("poistaa keskeneräisen lähetyksen kun jälkivaihe kaatuu", async () => {
    bindFails = true;
    await expect(yt.createRawBroadcast(input)).rejects.toThrow(/keskeneräinen lähetys poistettiin/);
    expect(calls).toContain("DELETE v3/videos");
  });
});
