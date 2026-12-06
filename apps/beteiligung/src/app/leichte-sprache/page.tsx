import { SiteHeader } from "@/components/SiteHeader";

export const metadata = { title: "In Leichter Sprache" };

/**
 * The fixed explanation in Leichte Sprache (roadmap T3; Florian 2026-12-06: the fixed pages always).
 * A draft written by the machine: to be checked by people who write Leichte Sprache before it counts as such.
 */
export default function LeichteSprache() {
  return (
    <>
      <SiteHeader />
      <main className="wrap legal leicht">
        <h1>streit.bar in Leichter Sprache</h1>

        <h2>Was ist streit.bar?</h2>
        <p>Die Stadt will etwas machen.</p>
        <p>Zum Beispiel: Auf jedes neue Haus soll eine Solar-Anlage. Eine Solar-Anlage macht Strom aus Sonnen-Licht.</p>
        <p>Bevor die Stadt entscheidet, fragt sie die Menschen in der Stadt.</p>
        <p>Was denken Sie darüber? Das können Sie hier sagen.</p>

        <h2>Wie mache ich mit?</h2>
        <p>Sie lesen einen Satz. Dann drücken Sie einen Knopf:</p>
        <ul>
          <li>
            <strong>Zustimmen:</strong> Der Satz ist richtig.
          </li>
          <li>
            <strong>Ablehnen:</strong> Der Satz ist falsch.
          </li>
          <li>
            <strong>Überspringen:</strong> Dazu sage ich nichts.
          </li>
        </ul>
        <p>Sie müssen sich nicht anmelden. Sie müssen keinen Namen sagen.</p>
        <p>Sie können auch einen eigenen Satz schreiben. Oder einen langen Brief schicken.</p>
        <p>Unter vielen Sätzen steht: In Leichter Sprache. Dort steht der Satz noch einmal in Leichter Sprache.</p>

        <h2>Was passiert mit meiner Meinung?</h2>
        <p>Ein Computer-Programm liest alle Briefe. Es sucht die wichtigen Sätze.</p>
        <p>Ein Mensch von der Stadt prüft diese Sätze.</p>
        <p>Dann können alle über die Sätze abstimmen.</p>
        <p>Am Ende sieht die Stadt: Wo sind sich die Menschen einig? Und wo streiten sie?</p>
        <p>Danach entscheidet der Stadt-Rat. Der Stadt-Rat sind gewählte Menschen aus Ihrer Stadt.</p>

        <h2>Tatsache oder Meinung?</h2>
        <p>Manche Sätze sind Tatsachen. Man kann sie prüfen. Zum Beispiel: Ein Haus braucht so viel Strom im Jahr.</p>
        <p>Andere Sätze sind Meinungen. Zum Beispiel: Das ist gerecht.</p>
        <p>Über Tatsachen kann ein Fach-Mensch Auskunft geben. Über Meinungen entscheidet der Stadt-Rat.</p>

        <h2>Was ist aus meinem Satz geworden?</h2>
        <p>Schreiben Sie einen eigenen Satz? Dann bekommen Sie einen Link. Ein Link ist eine Adresse im Internet.</p>
        <p>Dort steht: Was ist mit Ihrem Satz passiert?</p>

        <h2>Sie haben kein Internet?</h2>
        <p>Sie können auch anrufen. Oder Sie gehen in das Bürger-Büro von Ihrer Stadt.</p>
        <p>Die Telefon-Nummer steht auf der Seite von Ihrer Stadt.</p>

        <p className="small muted">Entwurf: Fachleute für Leichte Sprache prüfen diesen Text noch.</p>
      </main>
    </>
  );
}
