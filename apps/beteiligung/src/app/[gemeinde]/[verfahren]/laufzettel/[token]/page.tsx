import { sql } from "@policy/db";
import { KERN_SHORT_FAMILY } from "@policy/pipeline/kern";
import Link from "next/link";
import { notFound } from "next/navigation";

import { AutoRefresh } from "@/components/AutoRefresh";
import { CopyLink } from "@/components/CopyLink";
import { batchTokens } from "@/lib/absender";
import { PublicFrame } from "@/components/PublicFrame";
import { publishedBundle } from "@/lib/bericht";
import { publicDecision } from "@/lib/beschluss";
import { decisionDate, outcomeOf, type PublicDecision } from "@/lib/beschluss-words";
import { myContributions } from "@/lib/beitraege";
import { getPublicCampaign } from "@/lib/campaigns";
import { getDb } from "@/lib/db";
import { QUESTIONS, STEPS } from "@/lib/params";
import { getParticipant } from "@/lib/teilnahme";
import { REJECT } from "@/lib/vocab";

import { objectToAssignment } from "../../actions";
import { Beitraege } from "../../Beitraege";
import { FollowForm } from "../../FollowForm";
import "../../../public.css";
import "../../tueren.css";

export const metadata = { title: "Laufzettel" };

type Row = Record<string, unknown>;
const date = new Intl.DateTimeFormat("de-DE", { day: "numeric", month: "short" });
const TYP = { T: "Tatsache", W: "Wertung", G: "Gemischt", verfahren: "Ausgestaltung" } as Record<string, string>;
const TYP_LONG = { T: "Tatsachenfrage · lässt sich klären", W: "Wertungsfrage · entscheidet die Politik", G: "Tatsache und Wertung · beides zugleich", verfahren: "Ausgestaltung · eine Frage der Gestaltung" } as Record<
  string,
  string
>;
const pct = (p: unknown) => `${Math.round(Number(p ?? 0) * 100)} %`;

function place(r: { typ: string; schritt: string | null; frage: string | null }): string {
  const q = QUESTIONS.find((x) => x.key === r.frage);
  const s = STEPS.find((x) => x.key === r.schritt);
  if (!s) return `Die Maßnahme selbst · ${TYP[r.typ] ?? r.typ}`;
  return `${q ? q.label : s.label} · ${TYP[r.typ] ?? r.typ}`;
}

interface MoveView {
  id: string;
  quote: string;
  kern: string;
  aussage: string;
  typ: string;
  schritt: string | null;
  frage: string | null;
  route: string | null;
  state: string;
  stance: number;
  match: { pSame?: number; pOpposite?: number; node?: string | null } | null;
  decision: { action?: string; reason?: string; einspruch?: boolean; etikett?: boolean; etikett_offen?: boolean } | null;
  decidedBy: string | null;
  /** Held back because the statement speaks to the machine (kern/anweisung.ts). */
  heldBack: boolean;
  /** The source it cites, once the editors confirmed it (B2). */
  source: string | null;
  node: null | {
    id: string;
    ord: number;
    status: string;
    text: string;
    typ: string;
    schritt: string | null;
    frage: string | null;
    releasedAt: string | null;
    releasedBy: string | null;
    /** The counts of the published result; none while the procedure runs (no public interim counts). */
    tally: { agree: number; disagree: number } | null;
    mergedOrd: number | null;
  };
  matchOrd: number | null;
  own: boolean;
}

/** What became of one argument, in the words of Stephan's Laufzettel. */
/** Where the procedure stands after the vote: closed, report out, council decided — and whether two persons release (mode "zwei"). */
type After = { state: string; decision: PublicDecision | null; twoPersons?: boolean };

/**
 * The fifth station (Stephan, paper v10, "Der Rückweg"): what the council made of the point. Before
 * the decision it says where things stand, so the slip never ends at the report.
 */
function Beschluss({ n, own, after }: { n: NonNullable<MoveView["node"]>; own: boolean; after: After }) {
  const d = after.decision;
  const subject = own ? "Ihr Punkt" : `Punkt ${n.ord}, zu dem Ihr Beitrag gehört,`;
  let head: string;
  let body: string | null = null;
  let tone = "wait";
  if (d) {
    const p = d.points[n.id];
    const when = decisionDate(d.datum);
    head = `${subject} lag dem ${d.gremium}${when ? ` am ${when}` : ""} vor.`;
    if (p) {
      const o = outcomeOf(p.outcome);
      body = `Ergebnis: ${o?.lower ?? p.outcome}${p.reason ? `. ${p.reason.replace(/\.?$/, ".")}` : "."}`;
      tone = p.outcome === "nicht_beruecksichtigt" ? "no" : "yes";
    } else {
      body = `Zu diesem Punkt hat die Verwaltung nichts Eigenes vermerkt.${d.summary ? ` Beschlossen wurde: ${d.summary}` : ""}`;
    }
  } else if (after.state === "veroeffentlicht") {
    head = "Der Bericht ist veröffentlicht.";
    body = `Jetzt berät der Gemeinderat. Was er mit Punkt ${n.ord} macht, steht dann hier.`;
  } else if (after.state === "auswertung" || after.state === "bericht") {
    head = "Die Beteiligung ist geschlossen.";
    body = "Die Stadt wertet aus und schreibt den Bericht. Danach berät der Gemeinderat; was er mit dem Punkt macht, steht dann hier.";
  } else {
    return null;
  }
  return (
    <div className={`fate-council ${tone}`}>
      <p className="fate-council-k">Station 5 · Der Beschluss</p>
      <p className="fate-council-h">{head}</p>
      {body ? <p>{body}</p> : null}
    </div>
  );
}

function Fate({ m, base, token, short, after }: { m: MoveView; base: string; token: string; short: boolean; after: After }) {
  const n = m.node;
  const own = m.own;
  let head: string;
  let body: string | null = null;
  if (m.state === "verworfen") {
    head = "Nicht in die Abstimmung aufgenommen";
    body = `Die Redaktion hat diesen Beitrag verworfen${m.decision?.reason ? `: ${REJECT[m.decision.reason as keyof typeof REJECT] ?? m.decision.reason}` : ""}. Er bleibt im Protokoll.`;
  } else if ((m.state === "vorgelegt" || !n || n.status !== "released") && after.state !== "offen") {
    head = "Kam vor Schluss nicht mehr zur Abstimmung";
    body = `Die Beteiligung wurde geschlossen, bevor die Redaktion über ${short ? "Ihren Punkt" : "dieses Argument"} entschieden hatte.`;
  } else if (m.state === "verknuepft" && m.decision?.etikett_offen && n) {
    head = "Ihr Einspruch zum Etikett liegt bei der Redaktion";
    body = `Ihr Beitrag gehört weiter zu Punkt ${n.ord}, Ihre Stimme zählt dort. Die Redaktion prüft, ob der Punkt richtig als Tatsache oder Wertung eingeordnet ist.`;
  } else if (m.state === "vorgelegt" && m.heldBack) {
    head = "Zur Prüfung zurückgestellt";
    body = "Ihr Text enthält vielleicht eine Anweisung an die Maschine statt eines Arguments. Ein Mensch aus der Redaktion liest ihn und entscheidet, was daraus wird.";
  } else if (m.state === "vorgelegt" || !n || n.status !== "released") {
    head = m.decision?.etikett ? "Ihr Einspruch zum Etikett liegt bei der Redaktion" : m.decision?.einspruch ? "Ihr Einspruch liegt bei der Redaktion" : `Ein Mensch aus der Redaktion prüft ${short ? "Ihren Punkt" : "dieses Argument"}`;
    body = n?.status === "released" ? `Die Frage ist, ob er zu Punkt ${n.ord} gehört.` : "Sobald entschieden ist, steht es hier.";
  } else if (own) {
    head = `Ihr Punkt ist jetzt Punkt ${n.ord}`;
    body = `${m.decidedBy?.startsWith("ki") ? "Die Maschine hat ihn" : after.twoPersons ? "Zwei Menschen aus der Redaktion haben ihn" : "Ein Mensch aus der Redaktion hat ihn"} geprüft und als neuen Punkt angelegt.${n.releasedAt ? ` Seit dem ${date.format(new Date(n.releasedAt))} stimmen andere darüber ab.` : ""}`;
  } else if (m.stance === -1) {
    head = `Ihr Punkt zählt als Widerspruch zu Punkt ${n.ord}`;
    body = "Er sagt das Gegenteil einer Aussage, die schon zur Abstimmung steht. Ihre Stimme zählt dort als Ablehnung.";
  } else {
    head = `Ihr Punkt gehört zu Punkt ${n.ord}`;
    body = "Diese Aussage stand schon zur Abstimmung. Ihre Stimme zählt dort, Ihr Satz gehört zu ihren Belegen.";
  }
  // B4 (Stephan's "Der Netzbetreiber sieht, dass seine Messdaten als Beleg an Punkt 7 hängen").
  if (m.source && n && n.status === "released" && m.state === "verknuepft") {
    body = `${body ?? ""} Ihre Quelle „${m.source}“ hängt als Beleg ${m.stance === -1 ? "gegen" : "für"} Punkt ${n.ord}.`.trim();
  }

  const byAuthor = m.decision?.action === "vom_verfasser_bestaetigt";
  const machine = {
    kern: m.kern,
    place: place(m),
    known: byAuthor
      ? `${m.stance === -1 ? "Gegenteil von" : "Gleich wie"} Punkt ${n?.ord ?? "?"} · Sicherheit ${pct(m.stance === -1 ? m.match?.pOpposite : m.match?.pSame)} · Ihnen zur Bestätigung gezeigt`
      : m.route === "auto"
        ? `Treffer auf Punkt ${m.matchOrd ?? "?"} · Sicherheit ${pct(m.match?.pSame)}`
        : m.route === "unsicher"
          ? `Treffer auf Punkt ${m.matchOrd ?? "?"} · Sicherheit ${pct(m.match?.pSame)} · unter der Schwelle, daher Vorlage`
          : m.route === "gegenteil"
            ? `Gegenteil von Punkt ${m.matchOrd ?? "?"} · Sicherheit ${pct(m.match?.pOpposite)} · daher Vorlage`
            : m.matchOrd
              ? `Neu, ähnlich wie Punkt ${m.matchOrd} · daher Vorlage`
              : "Neu · daher Vorlage",
    aussage: m.aussage,
  };
  const action = m.decision?.action;
  const editors = {
    kern: m.state === "verworfen" ? "—" : "übernommen",
    place: !n || n.status !== "released" ? "offen" : place(n) === machine.place ? "übernommen" : `Geändert: ${place(n)}`,
    known:
      m.state === "verworfen"
        ? "Verworfen"
        : m.state === "vorgelegt"
          ? "offen"
          : action === "vom_verfasser_bestaetigt"
            ? "von Ihnen bestätigt"
            : action === "auto"
              ? "automatisch, ohne Vorlage"
              : own
                ? "neuer Punkt angelegt"
                : action === "zusammengefuehrt"
                  ? `Geändert: zu Punkt ${n?.ord} gelegt`
                  : action === "umgehaengt" || action === "neuer_punkt"
                    ? `Geändert: Punkt ${n?.ord} zugeordnet`
                    : "übernommen",
    aussage: !n || n.status !== "released" ? "offen" : !own ? `gehört zu „${n.text}“` : n.text === m.aussage ? "übernommen" : `Geändert: „${n.text}“`,
  };
  const rows: [string, string, string][] = [
    // A point the author confirmed as already there was never decomposed: no core to show.
    ...(byAuthor ? [] : [["Kern erkannt", machine.kern, editors.kern] as [string, string, string]]),
    ["Stelle in der Begründung", machine.place, editors.place],
    ["Bekannt oder neu?", machine.known, editors.known],
    ["Aussage formuliert", machine.aussage, editors.aussage],
  ];

  return (
    <section className="fate">
      <h2 className="serif">{head}</h2>
      {body ? <p>{body}</p> : null}
      {n && n.status === "released" && m.state === "verknuepft" ? (
        <div className="fate-point">
          <p className="small muted">So steht {own ? "er" : "der Punkt"} zur Abstimmung</p>
          <p className="fate-text serif">{n.text}</p>
          <p className="small">
            <span className="fate-typ">{TYP_LONG[n.typ] ?? n.typ}</span>
            {n.tally ? (
              <span className="muted num">
                {" "}
                · Im Ergebnis: {n.tally.agree} dafür, {n.tally.disagree} dagegen
              </span>
            ) : null}
          </p>
        </div>
      ) : null}
      {n && n.status === "released" && m.state === "verknuepft" ? <Beschluss n={n} own={own} after={after} /> : null}
      <details className="fate-diff">
        <summary>Was genau geändert wurde</summary>
        <table>
          <thead>
            <tr>
              <th scope="col">Station</th>
              <th scope="col" className="ki">
                Die Maschine hat vorgeschlagen
              </th>
              <th scope="col" className="rd">
                Die Redaktion hat entschieden
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([station, ki, rd]) => (
              <tr key={station}>
                <th scope="row">{station}</th>
                <td className="ki">{ki}</td>
                <td className={`rd${rd.startsWith("Geändert") ? " changed" : ""}`}>{rd}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
      {m.state === "verknuepft" && after.state === "offen" && !m.decision?.etikett_offen ? (
        <div className="fate-objections">
          <form action={objectToAssignment.bind(null, base.split("/")[1]!, base.split("/")[2]!, token, m.id, "punkt")}>
            <button type="submit" className="btn btn-quiet btn-small">
              Das meint mein Punkt nicht
            </button>
          </form>
          {n && n.typ !== "verfahren" ? (
            <form action={objectToAssignment.bind(null, base.split("/")[1]!, base.split("/")[2]!, token, m.id, "etikett")}>
              <button type="submit" className="btn btn-quiet btn-small" title={`Der Punkt ist als ${n.typ === "W" ? "Wertung" : "Tatsache"} eingeordnet.`}>
                {n.typ === "W" ? "Das ist keine Wertung, sondern eine Tatsache" : n.typ === "G" ? "Tatsache oder Wertung ist falsch eingeordnet" : "Das ist keine Tatsache, sondern eine Wertung"}
              </button>
            </form>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

/**
 * The tracking slip (Stephan's screen 4 and his "Laufzettel"): what became of
 * a door-2 point or of every argument in a door-3 statement — the machine's
 * proposal next to the editors' decision, station by station.
 */
export default async function Laufzettel({
  params,
  searchParams,
}: {
  params: Promise<{ gemeinde: string; verfahren: string; token: string }>;
  searchParams: Promise<{ einspruch?: string }>;
}) {
  const { gemeinde, verfahren, token } = await params;
  const { einspruch } = await searchParams;
  const c = await getPublicCampaign(gemeinde, verfahren);
  if (!c) notFound();
  const base = `/${c.tenant.slug}/${c.slug}`;
  const db = getDb();
  const s = (
    await db.execute(sql`
      SELECT s.id, s.door, s.text, s.created_at, s.author_org, f.filename, j.decided
      FROM submissions s LEFT JOIN campaign_files f ON f.submission_id = s.id
      LEFT JOIN judgments j ON j.subject_kind = 'submission' AND j.subject_id = s.id::text AND j.family = ${KERN_SHORT_FAMILY}
      WHERE s.consultation_id = ${c.consultationId} AND s.tracking_token = ${token}`)
  ).rows[0] as Row | undefined;
  if (!s) notFound();
  const moves = (
    await db.execute(sql`
      SELECT m.*, p.ord AS n_ord, p.status AS n_status, p.text AS n_text, p.typ AS n_typ, p.schritt AS n_schritt, p.frage AS n_frage,
        p.released_at AS n_released_at, p.released_by AS n_released_by,
        -- The point was opened from this very contribution (its first proposal is this move's sentence).
        (m.route IN ('neu', 'praezisierung') AND p.proposal->>'text' = m.aussage) AS n_own,
        (SELECT ord FROM map_points x WHERE x.id = (m.match->>'node')::uuid) AS match_ord,
        -- The source it cites, named only once confirmed; a merged entry under the name it was folded into (B2).
        (SELECT COALESCE(t.titel, b.titel) FROM belege b LEFT JOIN belege t ON t.id = b.merged_into
          WHERE b.id = m.beleg_id AND COALESCE(t.status, b.status) = 'bestaetigt') AS b_titel
      FROM moves m LEFT JOIN map_points p ON p.id = m.map_point_id
      WHERE m.submission_id = ${s.id as string} ORDER BY m.ord`)
  ).rows as Row[];
  const job = (
    await db.execute(sql`
      SELECT j.state FROM campaign_jobs j LEFT JOIN campaign_files f ON f.id = j.file_id
      WHERE j.submission_id = ${s.id as string} OR f.submission_id = ${s.id as string} ORDER BY j.created_at DESC LIMIT 1`)
  ).rows[0] as Row | undefined;
  const busy = job?.state === "wartet" || job?.state === "laeuft";
  const reading = !moves.length && busy;
  const failed = !moves.length && job?.state === "fehler";
  // Once the result is published, points carry the numbers of the results page (Aussage 41), not their internal order.
  const bundle = c.state === "veroeffentlicht" ? await publishedBundle(c) : null;
  const nrOf = new Map((bundle?.result.statements ?? []).map((x) => [x.id, x.nr]));
  const tallyOf = new Map((bundle?.result.statements ?? []).map((x) => [x.id, { agree: x.total.agree, disagree: x.total.disagree }]));
  const views: MoveView[] = moves.map((m) => ({
    id: m.id as string,
    quote: m.quote as string,
    kern: m.kern as string,
    aussage: m.aussage as string,
    typ: m.typ as string,
    schritt: (m.schritt as string | null) ?? null,
    frage: (m.frage as string | null) ?? null,
    route: (m.route as string | null) ?? null,
    state: m.state as string,
    stance: Number(m.stance),
    match: (m.match as MoveView["match"]) ?? null,
    decision: (m.decision as MoveView["decision"]) ?? null,
    decidedBy: (m.decided_by as string | null) ?? null,
    heldBack: ((m.flags as string[] | null) ?? []).includes("anweisung"),
    source: (m.b_titel as string | null) ?? null,
    matchOrd: m.match_ord == null ? null : (nrOf.get((m.match as { node?: string } | null)?.node ?? "") ?? Number(m.match_ord)),
    own: m.n_own === true,
    node: m.n_ord == null
      ? null
      : {
          id: m.map_point_id as string,
          ord: nrOf.get(m.map_point_id as string) ?? Number(m.n_ord),
          status: m.n_status as string,
          text: m.n_text as string,
          typ: m.n_typ as string,
          schritt: (m.n_schritt as string | null) ?? null,
          frage: (m.n_frage as string | null) ?? null,
          releasedAt: m.n_released_at ? String(m.n_released_at) : null,
          releasedBy: (m.n_released_by as string | null) ?? null,
          tally: tallyOf.get(m.map_point_id as string) ?? null,
          mergedOrd: null,
        },
  }));
  const isShort = s.door === "statement";
  // Several files sent together: each has its own slip, all share its number.
  const batch = isShort ? [] : await batchTokens(c.consultationId, token);
  const after: After = {
    state: c.state,
    decision: c.state === "veroeffentlicht" ? await publicDecision(c.id) : null,
    twoPersons: c.params.editorialMode === "zwei",
  };
  const confirmed = (s.decided as { answer?: string } | null)?.answer === "ja";
  // This browser's other points and statements in the procedure (not the files sent together with this one: listed above).
  const me = await getParticipant(c);
  const siblings = new Set([token, ...batch.map((b) => b.token)]);
  const others = me ? (await myContributions(c, me.id)).filter((b) => !siblings.has(b.token)) : [];

  return (
    <PublicFrame town={c.tenant} campaign={c} back>
      <AutoRefresh active={busy} everyMs={5000} />
      <main className="wrap door slip">
        <div className="slip-head">
          <p className="door-kicker">
            {isShort ? "Ihre Eingabe" : `Ihre Stellungnahme${s.filename ? ` „${s.filename as string}“` : ""}`} vom {date.format(new Date(String(s.created_at)))}
          </p>
          <p className="small muted num">Laufzettel Nr. {token.slice(0, 4)}</p>
        </div>
        {batch.length > 1 ? (
          <nav className="slip-batch" aria-label="Dateien derselben Einsendung">
            Sie haben {batch.length} Dateien zusammen eingereicht. Sie zählen als eine Stellungnahme; jede hat ihren eigenen Laufzettel:
            <ul>
              {batch.map((b) => (
                <li key={b.token}>
                  <Link href={`${base}/laufzettel/${b.token}`} aria-current={b.token === token ? "page" : undefined}>
                    {b.filename ? `„${b.filename}“` : `Datei ${b.token.split("-")[1] ?? 1}`}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        ) : null}
        {isShort ? <blockquote className="door-quote">„{s.text as string}“</blockquote> : null}
        {einspruch ? <p className="notice small">Ihr Einspruch ist angekommen. Ein Mensch aus der Redaktion sieht sich die Zuordnung noch einmal an.</p> : null}

        {reading ? (
          <section className="fate">
            <h2 className="serif">Die Maschine liest {isShort ? "Ihren Punkt" : "Ihre Stellungnahme"} gerade.</h2>
            <p>Das dauert etwa eine Minute. Danach prüft ein Mensch aus der Redaktion alles Neue. Diese Seite aktualisiert sich von selbst.</p>
          </section>
        ) : failed ? (
          <section className="fate">
            <h2 className="serif">Beim Lesen ist etwas schiefgegangen.</h2>
            <p>Die Redaktion sieht es und kümmert sich darum. Ihr Beitrag ist nicht verloren.</p>
          </section>
        ) : !views.length && c.state !== "offen" ? (
          <section className="fate">
            <h2 className="serif">{isShort ? "Ihr Punkt kam" : "Ihre Stellungnahme kam"} vor Schluss nicht mehr zur Abstimmung.</h2>
            <p>Die Beteiligung wurde geschlossen, bevor die Redaktion darüber entschieden hatte.</p>
          </section>
        ) : !views.length ? (
          <section className="fate">
            <h2 className="serif">Ein Mensch aus der Redaktion prüft Ihren Punkt.</h2>
            <p>Sobald entschieden ist, steht es hier.</p>
          </section>
        ) : isShort ? (
          views.map((m) => <Fate key={m.id} m={m} base={base} token={token} short after={after} />)
        ) : (
          <>
            <p className="pub-lead">
              {busy
                ? `Die Maschine liest noch; ${views.length} ${views.length === 1 ? "Argument hat" : "Argumente hat"} sie schon gefunden. Diese Seite aktualisiert sich von selbst.`
                : `Die Maschine hat ${views.length} ${views.length === 1 ? "Argument" : "Argumente"} darin gefunden. So steht jedes davon:`}
            </p>
            {views.map((m) => (
              <div key={m.id} className="slip-move">
                <blockquote className="door-quote small-quote">„{m.quote.replace(/\s+/g, " ")}“</blockquote>
                <Fate m={m} base={base} token={token} short={false} after={after} />
              </div>
            ))}
          </>
        )}

        {!after.decision ? <FollowForm gemeinde={c.tenant.slug} verfahren={c.slug} token={token} after={c.state === "veroeffentlicht" ? "decision" : "result"} /> : null}
        <div className="slip-keep">
          <p className="small muted">
            {confirmed ? "Sie haben bestätigt, dass Ihr Punkt schon da war. " : ""}In diesem Browser finden Sie den Laufzettel wieder auf der Seite der
            Beteiligung unter „Ihre Beiträge“. Für ein anderes Gerät setzen Sie ein Lesezeichen oder kopieren den Link.
          </p>
          <div className="slip-keep-actions">
            <CopyLink />
            {c.state === "offen" ? (
              <Link href={`${base}/abstimmen`} className="btn btn-quiet btn-small">
                Weiter abstimmen
              </Link>
            ) : c.state === "veroeffentlicht" ? (
              <Link href={`${base}/ergebnis`} className="btn btn-quiet btn-small">
                Zum Ergebnis
              </Link>
            ) : null}
          </div>
        </div>
        <Beitraege items={others} base={base} title="Ihre anderen Beiträge" className="slip-others" />
      </main>
    </PublicFrame>
  );
}
