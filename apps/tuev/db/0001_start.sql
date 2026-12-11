-- The Gesetzes-TÜV's own database (not streit.bar's). Everything the machine asked and fetched is kept,
-- so a rerun asks nothing twice and every sentence can be traced to its raw answer and its source as fetched.
-- json, not jsonb: answers come back exactly as stored (key order included), so prompts built from them hash the same.

-- Every model answer, keyed by its exact request (llm, jev: hash of the request; suche: lane + hash).
CREATE TABLE antworten (
  art text NOT NULL CHECK (art IN ('llm', 'jev', 'suche')),
  schluessel text NOT NULL,
  -- the bill (or x-ray case) that asked first; provenance only
  fall text NOT NULL,
  label text,
  -- jev: state + questions; suche: the request; llm: not kept (the bill text would be stored hundreds of times)
  anfrage json,
  antwort json NOT NULL,
  erstellt timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (art, schluessel)
);

-- Every page the machine fetched for a bill, as fetched (text or the reason it could not be read).
CREATE TABLE seiten (
  fall text NOT NULL,
  -- sha256 of the address, first 20 hex digits
  schluessel text NOT NULL,
  url text NOT NULL,
  ok boolean NOT NULL,
  abgerufen timestamptz NOT NULL,
  ergebnis json NOT NULL,
  PRIMARY KEY (fall, schluessel)
);

-- The bills.
CREATE TABLE gesetze (
  dip text PRIMARY KEY,
  drs text,
  titel text NOT NULL,
  url text,
  erfasst timestamptz NOT NULL DEFAULT now()
);

-- One run on a bill: the TÜV ('tuev') or the older x-ray ('roentgen'). A result is never changed; a new run
-- is a new row, and the pages show the latest.
CREATE TABLE laeufe (
  id bigserial PRIMARY KEY,
  dip text NOT NULL REFERENCES gesetze (dip),
  art text NOT NULL CHECK (art IN ('tuev', 'roentgen')),
  begonnen timestamptz NOT NULL,
  fertig timestamptz NOT NULL DEFAULT now(),
  -- git commit of the code that ran (with "+" when the working tree had changes)
  code text,
  ergebnis json NOT NULL
);
CREATE INDEX laeufe_dip_art ON laeufe (dip, art, fertig DESC);
