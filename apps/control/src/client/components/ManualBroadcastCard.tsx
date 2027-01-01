import { useEffect, useState } from "react";
import type {
  ManualBroadcast,
  ManualBroadcastPreview,
  ManualBroadcastRequest,
} from "../../shared/manualBroadcast";
import { api } from "../api";
import { todayInFinland } from "../format";
import { ConfirmButton } from "./ConfirmButton";
import { CopyButton } from "./CopyButton";

/** Ottelu, jota ei ole tulospalvelussa: pelkkä raakalähetys ilman selostusta.
 *
 *  Oma korttinsa eikä osa ottelun valintaa, koska tästä ei synny työtä —
 *  valinta johtaisi tilakorttiin, joka odottaa relayta jota ei koskaan tule. */

interface Props {
  notify: (kind: "ok" | "error", text: string) => void;
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

export function ManualBroadcastCard({ notify }: Props) {
  const [items, setItems] = useState<ManualBroadcast[]>([]);
  const [open, setOpen] = useState(false);
  const [playlists, setPlaylists] = useState<{ id: string; title: string }[]>([]);
  const [form, setForm] = useState<ManualBroadcastRequest>(() => ({
    home: "",
    away: "",
    date: todayInFinland(),
    time: "",
    venue: "",
    playlistId: null,
  }));
  const [preview, setPreview] = useState<ManualBroadcastPreview | null>(null);
  const [busy, setBusy] = useState<"preview" | "create" | null>(null);

  useEffect(() => {
    api.manualBroadcasts().then(setItems, (err) => notify("error", message(err)));
  }, [notify]);

  useEffect(() => {
    if (!open) return;
    // Soittolista on vapaaehtoinen: ilman listausta luonti toimii yhä.
    api.youtubePlaylists().then(setPlaylists, () => setPlaylists([]));
  }, [open]);

  const set = (patch: Partial<ManualBroadcastRequest>) => setForm((f) => ({ ...f, ...patch }));

  const check = async () => {
    setBusy("preview");
    try {
      setPreview(await api.manualPreview(form));
    } catch (err) {
      notify("error", message(err));
    } finally {
      setBusy(null);
    }
  };

  const create = async () => {
    setBusy("create");
    try {
      const { broadcast, thumbnailError } = await api.createManual(form);
      setItems((rows) => [...rows, broadcast]);
      setPreview(null);
      setOpen(false);
      if (thumbnailError) notify("error", `Lähetys luotiin, mutta kansikuva jäi asettamatta: ${thumbnailError}`);
      else notify("ok", "Raakalähetys luotu");
    } catch (err) {
      notify("error", message(err));
    } finally {
      setBusy(null);
    }
  };

  const forget = async (videoId: string) => {
    try {
      setItems(await api.forgetManual(videoId));
    } catch (err) {
      notify("error", message(err));
    }
  };

  const field = (key: "home" | "away" | "venue" | "date" | "time", label: string, type = "text") => (
    <label className="field">
      <span className="field__label">{label}</span>
      <input
        className="field__input"
        type={type}
        value={form[key]}
        onChange={(e) => set({ [key]: e.target.value })}
      />
    </label>
  );

  return (
    <section className="card manual" data-testid="manual-card">
      <h2 className="card__title">Raakalähetys ilman tulospalvelua</h2>

      {items.map((b) => (
        <div key={b.videoId} className="manual__item" data-testid="manual-item">
          <strong>
            {b.home} – {b.away}
          </strong>
          <span className="muted">{b.scheduledLocal} · ei selostusta</span>
          <a href={b.watchUrl} target="_blank" rel="noreferrer">
            {b.watchUrl}
          </a>
          <p className="field__hint">Valitse tämä lähetys kuvauspuhelimessa. Se alkaa, kun puhelin alkaa lähettää.</p>
          <CopyButton text={b.shareMessage} label="Kopioi jakoviesti" className="btn--wide" />
          <ConfirmButton
            label="Poista listalta"
            confirmLabel="Vahvista — YouTubeen se jää"
            className="btn--wide"
            onConfirm={() => void forget(b.videoId)}
          />
        </div>
      ))}

      {!open && (
        <button type="button" className="btn btn--ghost btn--wide" onClick={() => setOpen(true)}>
          Syötä ottelu käsin
        </button>
      )}

      {open && !preview && (
        <form
          className="manual__form"
          onSubmit={(e) => {
            e.preventDefault();
            void check();
          }}
        >
          <p className="field__hint">Ottelulle, jota ei ole tulospalvelussa. Luo yhden YouTube-lähetyksen ilman selostusta.</p>
          {field("home", "Kotijoukkue")}
          {field("away", "Vierasjoukkue")}
          {field("date", "Päivä", "date")}
          {field("time", "Alkaa klo (Suomen aikaa)", "time")}
          {field("venue", "Paikka")}
          <label className="field">
            <span className="field__label">Soittolista</span>
            <select
              className="field__input"
              value={form.playlistId ?? ""}
              onChange={(e) => set({ playlistId: e.target.value || null })}
            >
              <option value="">Ei soittolistaa</option>
              {playlists.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className="btn btn--primary btn--wide" disabled={busy !== null}>
            {busy === "preview" ? "Tarkistetaan…" : "Tarkista tiedot"}
          </button>
          <button type="button" className="btn btn--ghost btn--wide" onClick={() => setOpen(false)}>
            Sulje
          </button>
        </form>
      )}

      {open && preview && (
        <div className="manual__form" data-testid="manual-preview">
          <span className="field__label">Otsikko</span>
          <strong>{preview.title}</strong>
          <span className="field__label">Alkaa</span>
          <span>{preview.scheduledLocal}</span>
          <span className="field__label">Jakoviesti</span>
          <pre className="manual__share">{preview.shareMessage}</pre>
          <button
            type="button"
            className="btn btn--primary btn--wide"
            disabled={busy !== null}
            onClick={() => void create()}
          >
            {busy === "create" ? "Luodaan lähetystä YouTubeen…" : "Luo lähetys YouTubeen"}
          </button>
          <button
            type="button"
            className="btn btn--ghost btn--wide"
            disabled={busy !== null}
            onClick={() => setPreview(null)}
          >
            Muokkaa
          </button>
        </div>
      )}
    </section>
  );
}
