/** Käsin syötetyn ottelun **raakalähetys**: pelkkä raakalähetys ottelulle, jota
 *  tulospalvelussa ei ole (harjoitusottelu).
 *
 *  Tästä EI synny työtä (`Job`). Selostus rakentuu tulospalvelun tapahtumista,
 *  joten ilman ottelu-id:tä relaylla ei ole mitään luettavaa — ja työ ilman
 *  sitä saisi ajastimen käynnistämään selostuksen, jolla ei ole sisältöä. */

export interface ManualBroadcastRequest {
  home: string;
  away: string;
  /** Suomen paikallinen päivä, YYYY-MM-DD (selaimen date-kentän muoto). */
  date: string;
  /** Suomen paikallisaika, HH:MM. */
  time: string;
  venue: string;
  /** null = ei soittolistaa. */
  playlistId?: string | null;
}

export interface ManualBroadcastPreview {
  title: string;
  description: string;
  shareMessage: string;
  scheduledLocal: string;
}

export interface ManualBroadcast {
  videoId: string;
  home: string;
  away: string;
  /** ISO/UTC. */
  startsAt: string;
  scheduledLocal: string;
  title: string;
  watchUrl: string;
  shareMessage: string;
  createdAt: string;
}

export interface ManualBroadcastCreated {
  broadcast: ManualBroadcast;
  /** Luonti onnistui, mutta kansikuva ei: kerrotaan, ei kaadeta. */
  thumbnailError: string | null;
}
