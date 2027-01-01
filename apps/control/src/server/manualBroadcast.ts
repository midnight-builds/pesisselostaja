/** Raakalähetys ottelulle, jota ei ole tulospalvelussa.
 *
 *  Tarkoituksella irti töistä, ajastimesta ja relaysta: ks.
 *  `shared/manualBroadcast.ts`. Oma tiedostonsa `run/`:ssa on olemassa kahdesta
 *  syystä — jakoviesti ja linkki löytyvät sivun latauksen jälkeen, ja kone
 *  tunnistaa jo luodun ottelun (sama peruste kuin #204: kaksi samannimistä
 *  raakalähetystä tarkoittaa että kuvaaja valitsee puolet ajasta väärän). */
import { createStore } from "./store.js";
import { uploadThumbnail } from "./broadcastThumbnails.js";
import { createRawBroadcast } from "./youtube.js";
import {
  buildDescription,
  buildMatchupLabel,
  buildThumbnailHeadline,
  buildTitle,
  formatScheduledLocal,
  renderShareTemplate,
  scheduledStartTimeFromLocal,
  TITLE_MAX_LENGTH,
  type AnyMatchTemplateInput,
  type ShareTemplate,
} from "./templates.js";
import type {
  ManualBroadcast,
  ManualBroadcastCreated,
  ManualBroadcastPreview,
  ManualBroadcastRequest,
} from "../shared/manualBroadcast.js";

/** Operaattorin korjattavissa oleva syötevirhe (400). */
export class ManualInputError extends Error {}
/** Sama ottelu on jo luotu tai luonti on kesken (409). */
export class ManualDuplicateError extends Error {}

const store = createStore<ManualBroadcast[]>("manual-broadcasts.json", []);

/** Listalla pidetään ottelupäivän yli, ei arkistona: tallenteet ovat kanavalla. */
const KEEP_AFTER_START_MS = 24 * 60 * 60_000;
/** Ottelun voi luoda vielä sen alettua, mutta eilinen päivä on näppäilyvirhe. */
const MAX_LATE_MS = 3 * 60 * 60_000;

interface Parsed {
  home: string;
  away: string;
  venue: string;
  localDate: string;
  localTime: string;
  startsAt: string;
  playlistId: string | null;
}

function text(raw: unknown, label: string, max: number): string {
  const value = typeof raw === "string" ? raw.replace(/\s+/g, " ").trim() : "";
  if (!value) throw new ManualInputError(`${label} puuttuu.`);
  if (value.length > max) throw new ManualInputError(`${label} on liian pitkä (enintään ${max} merkkiä).`);
  // YouTube hylkää kulmasulut otsikossa ja kuvauksessa.
  if (/[<>]/.test(value)) throw new ManualInputError(`${label} ei saa sisältää merkkejä < tai >.`);
  return value;
}

export function parseManualRequest(raw: unknown, nowMs: number = Date.now()): Parsed {
  const body = (raw && typeof raw === "object" ? raw : {}) as Partial<Record<keyof ManualBroadcastRequest, unknown>>;
  const home = text(body.home, "Kotijoukkue", 40);
  const away = text(body.away, "Vierasjoukkue", 40);
  const venue = text(body.venue, "Paikka", 60);

  const d = typeof body.date === "string" ? body.date.match(/^(\d{4})-(\d{2})-(\d{2})$/) : null;
  if (!d) throw new ManualInputError("Päivä puuttuu.");
  if (typeof body.time !== "string" || !/^\d{2}:\d{2}$/.test(body.time)) {
    throw new ManualInputError("Kellonaika puuttuu.");
  }
  const localDate = `${Number(d[3])}.${Number(d[2])}.${d[1]}`;
  let startsAt: string;
  try {
    startsAt = scheduledStartTimeFromLocal(localDate, body.time);
  } catch {
    throw new ManualInputError("Päivä tai kellonaika ei kelpaa.");
  }
  if (Date.parse(startsAt) < nowMs - MAX_LATE_MS) {
    throw new ManualInputError("Alkamisaika on menneisyydessä — tarkista päivä.");
  }

  const playlistId = typeof body.playlistId === "string" && body.playlistId ? body.playlistId : null;
  return { home, away, venue, localDate, localTime: body.time, startsAt, playlistId };
}

function templateInput(p: Parsed): AnyMatchTemplateInput {
  return {
    matchId: null,
    home: p.home,
    away: p.away,
    localDate: p.localDate,
    localTime: p.localTime,
    venue: p.venue,
  };
}

/** Operaattorin oma jakoviestipohja, josta pudotetaan rivit joiden linkkiä ei
 *  ole olemassa: selostettu lähetys ja tulospalvelun ottelusivu. */
function shareMessage(p: Parsed, template: ShareTemplate, watchUrl: string): string {
  const lines = template.lines.filter((l) => !/\{(narratedWatchUrl|matchUrl)\}/.test(l));
  return renderShareTemplate(
    { opening: template.opening, lines },
    { time: p.localTime, matchup: buildMatchupLabel(templateInput(p), 0), watchUrl }
  );
}

export function previewManual(p: Parsed, template: ShareTemplate): ManualBroadcastPreview {
  const input = templateInput(p);
  return {
    title: buildTitle(input, TITLE_MAX_LENGTH),
    description: buildDescription(input),
    shareMessage: shareMessage(p, template, "<youtube-linkki>"),
    scheduledLocal: formatScheduledLocal(p.localDate, p.localTime),
  };
}

export async function listManual(nowMs: number = Date.now()): Promise<ManualBroadcast[]> {
  return (await store.read())
    .filter((b) => Date.parse(b.startsAt) > nowMs - KEEP_AFTER_START_MS)
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}

/** Poistaa rivin ohjaamon listalta. EI koske YouTubeen. */
export async function forgetManual(videoId: string): Promise<void> {
  await store.update((rows) => rows.filter((b) => b.videoId !== videoId));
}

export interface ManualDeps {
  create: typeof createRawBroadcast;
  thumbnail: typeof uploadThumbnail;
}

/** Kaksi puhelinta tai tuplanapautus: tallennettu rivi syntyy vasta YouTube-
 *  kutsujen jälkeen, joten sekuntien mittainen luonti tarvitsee oman lukkonsa. */
let creating = false;

export async function createManual(
  p: Parsed,
  template: ShareTemplate,
  overrides: Partial<ManualDeps> = {}
): Promise<ManualBroadcastCreated> {
  const deps: ManualDeps = { create: createRawBroadcast, thumbnail: uploadThumbnail, ...overrides };
  if (creating) throw new ManualDuplicateError("Lähetyksen luonti on jo kesken — odota hetki.");
  creating = true;
  try {
    const key = (b: { home: string; away: string; startsAt: string }) =>
      `${b.home}|${b.away}|${b.startsAt}`.toLowerCase();
    const existing = (await store.read()).find((b) => key(b) === key(p));
    if (existing) {
      throw new ManualDuplicateError(
        `Tälle ottelulle on jo lähetys (${existing.watchUrl}). Jos se on väärä, poista se YouTubessa ja ohjaamon listalta.`
      );
    }

    const texts = previewManual(p, template);
    const created = await deps.create({
      title: texts.title,
      description: texts.description,
      localDate: p.localDate,
      localTime: p.localTime,
      venue: p.venue,
      playlistId: p.playlistId,
    });
    const broadcast: ManualBroadcast = {
      videoId: created.videoId,
      home: p.home,
      away: p.away,
      startsAt: p.startsAt,
      scheduledLocal: texts.scheduledLocal,
      title: created.title,
      watchUrl: created.watchUrl,
      shareMessage: shareMessage(p, template, created.watchUrl),
      createdAt: new Date().toISOString(),
    };
    // Ennen kansikuvaa: lähetys on jo olemassa, ja sen on oltava tiedossa
    // vaikka prosessi kuolisi kuvan renderöintiin.
    await store.update((rows) => [...rows, broadcast]);

    const thumbnail = await deps.thumbnail(created.videoId, {
      headline: buildThumbnailHeadline(templateInput(p)),
      datetime: texts.scheduledLocal,
      venue: p.venue,
      narrated: false,
    });
    return { broadcast, thumbnailError: thumbnail.ok ? null : (thumbnail.error ?? "tuntematon virhe") };
  } finally {
    creating = false;
  }
}
