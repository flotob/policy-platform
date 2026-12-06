/**
 * The rules of one procedure as the public reads them (roadmap T5; Stephan's v12 "Regeln vor dem Spiel"):
 * when it runs and when it may end, who can take part, who decides what comes to the vote, when agreement
 * counts, the cross-check by lot, from how many people camps are computed — and whether the council
 * decided them and whether they changed after the start. Built from the stored parameters, so the page
 * says what the evaluation will actually apply.
 */
import type { Campaign } from "./campaigns";

const day = (d: string) => new Date(d).toLocaleDateString("de-DE", { day: "numeric", month: "long", year: "numeric" });

export interface Rule {
  title: string;
  text: string;
}

export function rulesOf(c: Campaign, drawn: number, households = 0): Rule[] {
  const p = c.params;
  const out: Rule[] = [];
  const when =
    p.start && p.end ? `Vom ${day(p.start)} bis spätestens ${day(p.end)}.` : p.end ? `Bis spätestens ${day(p.end)}.` : p.start ? `Ab ${day(p.start)}.` : "";
  out.push({
    title: "Dauer",
    text: `${when ? `${when} ` : ""}Bringen ${p.saturationWindow} Eingaben in Folge keinen neuen Punkt mehr, gilt die Debatte als ausgeschöpft; dann empfiehlt das System, zu schließen. Schließen tut die Stadt.`,
  });
  const doors = [p.doors.abstimmen ? "abstimmen" : null, p.doors.kurzaussage ? "einen eigenen Punkt einbringen" : null, p.doors.stellungnahme ? "eine Stellungnahme einreichen" : null].filter(Boolean);
  out.push({
    title: "Wer mitmachen kann",
    text: `${p.access === "einladung" ? "Nur wer einen Zugangscode aus einer Einladung hat." : "Alle mit dem Link, ohne Anmeldung."} Man kann ${doors.length > 1 ? `${doors.slice(0, -1).join(", ")} und ${doors[doors.length - 1]}` : doors[0]}.`,
  });
  out.push({
    title: "Wer über neue Punkte entscheidet",
    text: {
      mensch: "Ein Mensch aus der Redaktion der Stadt prüft jeden neuen Punkt, bevor er zur Abstimmung kommt. Die Maschine macht nur Vorschläge.",
      zwei: "Zwei verschiedene Menschen aus der Redaktion der Stadt geben jeden neuen Punkt und jede Änderung frei.",
      assistiert: "Die Maschine entscheidet vorläufig; ein Mensch aus der Redaktion bestätigt oder korrigiert jede Entscheidung.",
      ki: "Die Maschine entscheidet über neue Punkte; die Redaktion prüft Stichproben. Der Bericht sagt das.",
    }[p.editorialMode],
  });
  out.push({
    title: "Wann Einigkeit zählt",
    text: `Eine Aussage gilt als Einigkeit, wenn in jedem Lager mindestens ${Math.round(p.bridgeThreshold * 100)} % zustimmen, genug abgestimmt haben und es kein Zufall der kleinen Zahl ist. Sie muss auch halten, wenn in jedem Lager ein Zehntel der Stimmen wegfällt, die sie tragen.`,
  });
  if (drawn > 0) {
    out.push({
      title: "Gegenprobe durch Los",
      text: `Die Stadt hat ${drawn.toLocaleString("de-DE")} zufällig ausgeloste Einwohnerinnen und Einwohner per Brief eingeladen. Trägt eine Einigkeit bei ihnen nicht, steht sie im Bericht nur unter Vorbehalt.`,
    });
  }
  if (households > 0) {
    out.push({
      title: "Haushaltscodes",
      text: `Jeder Haushalt hat einen Code bekommen, der mit keinem Namen verknüpft ist. Bis zu ${c.params.householdMax} Personen eines Haushalts können ihn nutzen; ihre Stimmen gelten als bestätigt, und jede Einigkeit wird auch bei ihnen geprüft. Ohne Code mitzumachen geht trotzdem.`,
    });
  }
  out.push({
    title: "Notbremse",
    text: p.notbremse
      ? `Gezogen am ${day(p.notbremse.am)}: ${p.notbremse.grund} Ausgewertet werden nur die Stimmen der Ausgelosten und der mit Haushaltscode Bestätigten; die Landkarte der Argumente gilt unverändert.`
      : "Ist die offene Abstimmung erkennbar verfälscht, kann die Stadt die Notbremse ziehen. Dann zählen nur die Stimmen der Ausgelosten und der mit Haushaltscode Bestätigten, und der Bericht sagt, warum.",
  });
  out.push({
    title: "Lager",
    text: `Lager berechnet die Auswertung erst, wenn mindestens ${p.minParticipants} Menschen genug Aussagen bewertet haben. Vorher zählt sie die Stimmen aller zusammen.`,
  });
  if (p.rulesDecided || p.rulesChangedAt) {
    out.push({
      title: "Beschluss",
      text: [
        p.rulesDecided ? `Der Gemeinderat hat diese Regeln am ${day(p.rulesDecided)} beschlossen.` : "",
        p.rulesChangedAt ? `Geändert am ${day(p.rulesChangedAt)}, nachdem die Beteiligung begonnen hatte.` : "",
      ]
        .filter(Boolean)
        .join(" "),
    });
  }
  return out;
}
