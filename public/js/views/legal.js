/*
 * Impressum, Datenschutzerklärung, AGB and the AVV (Art. 28 GDPR).
 * The texts are complete drafts for a German B2B SaaS. Fields marked
 * [in yellow] must be filled with the operator's details, and the texts
 * must be reviewed by a lawyer before the product is sold (spec 9).
 */
import { html, raw, mount, on } from '../core/dom.js';
import { t, getLang } from '../core/i18n.js';
import { ico } from '../core/ui.js';
import { fmtDate } from '../core/format.js';

const ph = (s) => '<span class="ph">[' + s + ']</span>';
const OP = { name: ph('Firmenname des Betreibers'), addr: ph('Straße Nr., PLZ Ort'), mail: ph('E-Mail-Adresse'), phone: ph('Telefon'),
  reg: ph('Registergericht, HRB-Nummer'), vat: ph('USt-IdNr.'), rep: ph('Vertretungsberechtigte Person(en)') };

const TEXT = {
  impressum: `<h2>Angaben gemäß § 5 DDG</h2>
<p>${OP.name}<br>${OP.addr}<br>Deutschland</p>
<p>Vertreten durch: ${OP.rep}</p>
<h3>Kontakt</h3><p>Telefon: ${OP.phone}<br>E-Mail: ${OP.mail}</p>
<h3>Registereintrag</h3><p>${OP.reg}</p>
<h3>Umsatzsteuer-ID</h3><p>Umsatzsteuer-Identifikationsnummer gemäß § 27a UStG: ${OP.vat}</p>
<h3>Verantwortlich für den Inhalt nach § 18 Abs. 2 MStV</h3><p>${OP.rep}, ${OP.addr}</p>
<h3>EU-Streitschlichtung</h3><p>Der Vertragsmanager richtet sich ausschließlich an Unternehmer im Sinne des § 14 BGB. Wir sind nicht bereit und nicht verpflichtet, an Streitbeilegungsverfahren vor einer Verbraucherschlichtungsstelle teilzunehmen.</p>
<h3>Haftung für Inhalte und Links</h3><p>Die Inhalte dieser Anwendung wurden mit größter Sorgfalt erstellt. Für die Richtigkeit, Vollständigkeit und Aktualität der Inhalte übernehmen wir keine Gewähr, soweit gesetzlich zulässig. Für Inhalte externer Links sind ausschließlich deren Betreiber verantwortlich.</p>`,

  datenschutz: `<h2>1. Verantwortlicher</h2>
<p>Verantwortlich für die Verarbeitung personenbezogener Daten beim Betrieb dieser Anwendung und ihrer Webseiten ist ${OP.name}, ${OP.addr}, E-Mail: ${OP.mail}.</p>
<p>Soweit unsere Kunden (Makler- und Vermittlungsbüros) im Vertragsmanager Daten ihrer eigenen Kundinnen und Kunden verarbeiten, ist das jeweilige Büro Verantwortlicher; wir verarbeiten diese Daten als Auftragsverarbeiter nach Art. 28 DSGVO auf Grundlage des Auftragsverarbeitungsvertrags (AVV), der jedem Büro in den Einstellungen zur Verfügung steht.</p>
<h2>2. Welche Daten wir verarbeiten</h2>
<ul><li><b>Konto- und Nutzungsdaten:</b> Name, geschäftliche E-Mail-Adresse, Rolle, Passwort-Hash (bcrypt), Zwei-Faktor-Geheimnis, Anmeldezeitpunkte, IP-Adresse bei Anmeldung, fehlgeschlagene Anmeldungen, Exporte und Rechteänderungen (Zugriffsprotokoll).</li>
<li><b>Vertragsdaten der Büros:</b> Firmenname, Anschrift, Ansprechpartner, Tarif, Rechnungs- und Zahlungsinformationen (Zahlungen werden über Stripe abgewickelt; Kartendaten erreichen unsere Server nicht).</li>
<li><b>Inhaltsdaten (im Auftrag):</b> Kontaktdaten, Vertragsdaten, Dokumente, E-Mails und Notizen, die die Büros über ihre Kundinnen und Kunden erfassen.</li>
<li><b>Technische Daten:</b> Server-Protokolle ohne Inhaltsdaten (Zeitpunkt, Pfad, Statuscode, Antwortzeit, Anfrage-ID) zur Fehlersuche und Sicherheit.</li></ul>
<h2>3. Zwecke und Rechtsgrundlagen</h2>
<ul><li>Bereitstellung der Anwendung und Erfüllung des Nutzungsvertrags — Art. 6 Abs. 1 lit. b DSGVO.</li>
<li>Abrechnung und gesetzliche Aufbewahrung (§ 147 AO, § 257 HGB) — Art. 6 Abs. 1 lit. c DSGVO.</li>
<li>Sicherheit, Missbrauchserkennung (z. B. Begrenzung von Anmeldeversuchen, Zugriffsprotokoll) — Art. 6 Abs. 1 lit. f DSGVO; unser berechtigtes Interesse ist der sichere Betrieb.</li>
<li>Verarbeitung im Auftrag der Büros — Art. 28 DSGVO nach deren Weisung.</li></ul>
<h2>4. Cookies und lokale Speicherung</h2>
<p>Wir setzen ausschließlich technisch notwendige Mittel ein: ein HttpOnly-Sitzungscookie für die Anmeldung sowie lokale Einstellungen im Browser (Sprache, Darstellungsdichte, Ihre Cookie-Auswahl). Es findet kein Tracking, keine Reichweitenmessung und keine Werbung statt (§ 25 Abs. 2 Nr. 2 TDDDG).</p>
<h2>5. Empfänger und Auftragsverarbeiter</h2>
<ul><li><b>Hosting:</b> Render Services, Inc. — Rechenzentrum in Frankfurt am Main (EU). Datenbank und Dateien werden in der EU gespeichert.</li>
<li><b>Zahlungen (nur bei Abschluss eines Tarifs):</b> Stripe Payments Europe, Ltd., Irland.</li>
<li><b>E-Mail-Postfächer:</b> Verbindet ein Büro sein Postfach (z. B. Google Workspace, Microsoft 365, IONOS), werden E-Mails über den jeweiligen Anbieter abgerufen und versendet.</li>
<li><b>Texterkennung:</b> Bei der optionalen Texterkennung gescannter Dokumente lädt Ihr Browser die Erkennungs-Software und die deutschen Sprachdaten von cdn.jsdelivr.net bzw. tessdata.projectnaptha.com. Dabei wird Ihre IP-Adresse an diese Anbieter übermittelt; die Dokumente selbst verlassen Ihren Browser dabei nicht.</li></ul>
<p>Soweit Anbieter Daten außerhalb der EU verarbeiten können, erfolgt dies auf Grundlage eines Angemessenheitsbeschlusses (EU-US Data Privacy Framework) oder der EU-Standardvertragsklauseln.</p>
<h2>6. Speicherdauer</h2>
<p>Kontodaten speichern wir für die Dauer des Nutzungsvertrags. Inhaltsdaten werden nach Vertragsende gemäß AVV zurückgegeben oder gelöscht. E-Mail-Inhalte im Posteingang werden nach der vom Büro eingestellten Frist (Standard 24 Monate) gelöscht, Zugriffsprotokolle nach der eingestellten Frist (Standard 24 Monate). Rechnungsdaten bewahren wir gemäß den gesetzlichen Fristen (bis zu 10 Jahre) auf.</p>
<h2>7. Ihre Rechte</h2>
<p>Sie haben das Recht auf Auskunft (Art. 15), Berichtigung (Art. 16), Löschung (Art. 17), Einschränkung der Verarbeitung (Art. 18), Datenübertragbarkeit (Art. 20) und Widerspruch (Art. 21 DSGVO). Wenden Sie sich dazu an ${OP.mail}. Betrifft Ihr Anliegen Daten, die ein Büro über Sie im Vertragsmanager erfasst hat, wenden Sie sich bitte direkt an dieses Büro; wir unterstützen es bei der Erfüllung. Sie haben außerdem das Recht, sich bei einer Datenschutz-Aufsichtsbehörde zu beschweren (Art. 77 DSGVO).</p>
<h2>8. Sicherheit</h2>
<p>Übertragung ausschließlich verschlüsselt (TLS). Dokumente und Zugangsdaten werden mit AES-256-GCM verschlüsselt gespeichert, Passwörter nur als bcrypt-Hash. Die Daten jedes Büros sind auf Datenbankebene voneinander getrennt (Row-Level Security). Zwei-Faktor-Anmeldung, rollenbasierte Rechte, Zugriffsprotokolle und tägliche Sicherungen ergänzen den Schutz.</p>
<p>Stand: ${fmtDate(new Date().toISOString())}</p>`,

  agb: `<h2>§ 1 Geltungsbereich</h2>
<p>Diese Allgemeinen Geschäftsbedingungen gelten für die Nutzung der Software-as-a-Service-Anwendung „Vertragsmanager“ (die „Anwendung“) von ${OP.name} („Anbieter“) durch Unternehmer im Sinne des § 14 BGB („Kunde“). Abweichende Bedingungen des Kunden gelten nur, wenn der Anbieter ihnen schriftlich zustimmt.</p>
<h2>§ 2 Leistungen</h2>
<p>Der Anbieter stellt die Anwendung über das Internet zur Verfügung. Sie dient der Verwaltung von Kunden und Verträgen, Fristen und Wiedervorlagen, Dokumenten, eines gemeinsamen Posteingangs und von Kampagnen. Der Funktionsumfang ergibt sich aus der Leistungsbeschreibung des gewählten Tarifs. Anbindungen an Dritte (z. B. Versicherer, Versorger, Vergleichsportale) setzen eigene Verträge des Kunden mit diesen Dritten voraus.</p>
<h2>§ 3 Testphase</h2>
<p>Nach der Registrierung kann der Kunde die Anwendung 15 Tage kostenlos testen. Die Testphase endet automatisch; sie geht nicht ohne ausdrückliche Bestellung in einen kostenpflichtigen Vertrag über. Nach Ablauf bleiben die Daten erhalten; der Zugang kann bis zur Bestellung auf Lesen beschränkt werden.</p>
<h2>§ 4 Vertragsschluss, Laufzeit, Kündigung</h2>
<p>Der Vertrag kommt mit der Bestellung eines Tarifs zustande. Er läuft je nach Wahl monatlich oder jährlich und verlängert sich jeweils um die gewählte Laufzeit, wenn er nicht bis zum Ende der Laufzeit gekündigt wird. Die Kündigung ist jederzeit zum Ende der laufenden Abrechnungsperiode über die Abonnementverwaltung oder in Textform möglich. Das Recht zur außerordentlichen Kündigung bleibt unberührt.</p>
<h2>§ 5 Preise und Zahlung</h2>
<p>Es gelten die bei Bestellung angezeigten Preise zuzüglich der gesetzlichen Umsatzsteuer. Die Vergütung ist im Voraus für die gewählte Abrechnungsperiode fällig und wird über den Zahlungsdienstleister Stripe eingezogen. Gerät der Kunde in Zahlungsverzug, kann der Anbieter den Zugang nach Ankündigung auf Lesen beschränken; Daten werden deswegen nicht gelöscht.</p>
<h2>§ 6 Verfügbarkeit und Wartung</h2>
<p>Der Anbieter bemüht sich um eine Verfügbarkeit von 99 % im Jahresmittel, ausgenommen angekündigte Wartungsfenster und Störungen, die der Anbieter nicht zu vertreten hat. Daten werden täglich gesichert.</p>
<h2>§ 7 Pflichten des Kunden</h2>
<p>Der Kunde hält seine Zugangsdaten geheim, vergibt Rechte an seine Mitarbeiter nach dem Erforderlichkeitsprinzip und verarbeitet nur Daten, zu deren Verarbeitung er berechtigt ist. Er ist für die Inhalte, die er in die Anwendung einstellt, sowie für die Einhaltung des Wettbewerbsrechts bei Kampagnen (insbesondere Einwilligungen nach § 7 UWG) selbst verantwortlich. Die Anwendung versendet Marketing-Nachrichten nur an Empfänger mit erfasster Einwilligung und fügt eine Abmeldemöglichkeit hinzu.</p>
<h2>§ 8 Datenschutz</h2>
<p>Soweit der Anbieter personenbezogene Daten im Auftrag des Kunden verarbeitet, gilt der Auftragsverarbeitungsvertrag (AVV) nach Art. 28 DSGVO, den der Kunde in den Einstellungen abschließt. Die Daten werden in der EU gespeichert.</p>
<h2>§ 9 Gewährleistung</h2>
<p>Der Anbieter erhält die vereinbarte Beschaffenheit der Anwendung während der Vertragslaufzeit. Mängel sind unverzüglich in Textform mitzuteilen. Fristberechnungen beruhen auf den vom Kunden erfassten Daten; der Kunde prüft die eingetragenen Vertragsdaten. Vorschläge der Anwendung (z. B. erkannte Felder oder E-Mail-Zuordnungen) werden erst nach Bestätigung durch den Kunden übernommen.</p>
<h2>§ 10 Haftung</h2>
<p>Der Anbieter haftet unbeschränkt bei Vorsatz und grober Fahrlässigkeit, bei Verletzung von Leben, Körper oder Gesundheit sowie nach dem Produkthaftungsgesetz. Bei leicht fahrlässiger Verletzung einer wesentlichen Vertragspflicht ist die Haftung auf den vertragstypischen, vorhersehbaren Schaden begrenzt, höchstens auf die vom Kunden in den letzten zwölf Monaten gezahlte Vergütung. Im Übrigen ist die Haftung für leichte Fahrlässigkeit ausgeschlossen. Die Haftung für Datenverlust ist auf den Wiederherstellungsaufwand bei ordnungsgemäßer Datensicherung begrenzt.</p>
<h2>§ 11 Daten bei Vertragsende</h2>
<p>Der Kunde kann seine Daten bis zum Vertragsende exportieren. Nach Vertragsende löscht der Anbieter die Inhaltsdaten nach Ablauf von 30 Tagen, sofern keine gesetzliche Pflicht zur Aufbewahrung besteht.</p>
<h2>§ 12 Änderungen</h2>
<p>Der Anbieter kann diese Bedingungen mit einer Ankündigungsfrist von sechs Wochen in Textform ändern, wenn dies aus triftigem Grund erforderlich ist und den Kunden nicht unangemessen benachteiligt. Widerspricht der Kunde nicht innerhalb der Frist, gelten die Änderungen als angenommen; auf diese Folge wird in der Ankündigung hingewiesen.</p>
<h2>§ 13 Schlussbestimmungen</h2>
<p>Es gilt das Recht der Bundesrepublik Deutschland unter Ausschluss des UN-Kaufrechts. Ausschließlicher Gerichtsstand ist, soweit zulässig, der Sitz des Anbieters. Sollte eine Bestimmung unwirksam sein, bleibt die Wirksamkeit der übrigen Bestimmungen unberührt.</p>`
};

const TITLES = { impressum: 'legal.imprint', datenschutz: 'legal.privacy', agb: 'legal.terms' };
export const title = (p) => t(TITLES[p] || 'legal.imprint');
export function body(p) {
  return html`${getLang() === 'ar' ? html`<div class="extract-status warn mb4">${ico('info')}<span>${t('legal.de_binding')}</span></div>` : ''}
    <div class="legal">${raw(TEXT[p] || TEXT.impressum)}</div>
    <p class="f12 muted mt4">${ico('info', 'sm')} ${t('legal.review')}</p>`;
}
export function render(root, ctx) {
  const p = TEXT[ctx.params.page] ? ctx.params.page : 'impressum';
  mount(root, html`<div class="page-head"><div><div class="crumbs">${t('legal.title')}</div><h1>${title(p)}</h1></div>
    <div class="seg">${raw(['impressum', 'datenschutz', 'agb'].map((k) => '<button class="' + (k === p ? 'on' : '') + '" data-act="nav-to" data-to="/rechtliches/' + k + '">' + t(TITLES[k]) + '</button>').join(''))}</div></div>
    <div class="card pad">${body(p)}</div>`);
}

/** Auftragsverarbeitungsvertrag with the office's data filled in. */
export function avv(x) {
  const c = (v) => (v ? String(v).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch])) : null);
  const kunde = (c(x.company_name) || ph('Firma')) + ', ' + ([c(x.street), [c(x.postal_code), c(x.city)].filter(Boolean).join(' ')].filter(Boolean).join(', ') || ph('Anschrift'));
  return html`${getLang() === 'ar' ? html`<div class="extract-status warn mb4">${ico('info')}<span>${t('legal.de_binding')}</span></div>` : ''}<div class="legal" id="avv-text">${raw(`
<h2>Vertrag über die Auftragsverarbeitung gemäß Art. 28 DSGVO</h2>
<p>zwischen <b>${kunde}</b> („Verantwortlicher“) und <b>${OP.name}, ${OP.addr}</b> („Auftragsverarbeiter“).</p>
<h3>1. Gegenstand und Dauer</h3>
<p>Der Auftragsverarbeiter betreibt für den Verantwortlichen die Anwendung „Vertragsmanager“. Dieser Vertrag gilt für die Dauer des Nutzungsvertrags und darüber hinaus, solange der Auftragsverarbeiter personenbezogene Daten des Verantwortlichen verarbeitet.</p>
<h3>2. Art, Zweck und Umfang der Verarbeitung</h3>
<p>Speicherung, Organisation, Anzeige, Abgleich, Übermittlung auf Weisung (z. B. E-Mail-Versand) und Löschung von Daten zur Verwaltung von Kundenbeziehungen und Verträgen des Verantwortlichen (Fristen, Dokumente, Kommunikation, Kampagnen).</p>
<p><b>Arten von Daten:</b> Stammdaten und Kontaktdaten (Name, Anschrift, Telefon, E-Mail, Geburtsdatum), Vertragsdaten (Anbieter, Vertragsnummern, Laufzeiten, Zähler- und Policennummern, letzte vier Stellen der IBAN), Dokumente und deren Text, E-Mail-Korrespondenz, Kontakt- und Einwilligungshistorie, Nutzer- und Protokolldaten der Mitarbeiter des Verantwortlichen.</p>
<p><b>Betroffene Personen:</b> Kunden und Interessenten des Verantwortlichen, deren Haushaltsangehörige, Ansprechpartner bei Anbietern, Mitarbeiter des Verantwortlichen.</p>
<h3>3. Weisungen</h3>
<p>Der Auftragsverarbeiter verarbeitet die Daten nur auf dokumentierte Weisung des Verantwortlichen; die Nutzung der Anwendung durch den Verantwortlichen gilt als Weisung. Ist der Auftragsverarbeiter der Ansicht, dass eine Weisung gegen Datenschutzrecht verstößt, weist er den Verantwortlichen unverzüglich darauf hin.</p>
<h3>4. Pflichten des Auftragsverarbeiters</h3>
<ul><li>Vertraulichkeit: Alle mit der Verarbeitung befassten Personen sind zur Vertraulichkeit verpflichtet.</li>
<li>Sicherheit: Er trifft die technischen und organisatorischen Maßnahmen nach Art. 32 DSGVO (Anlage).</li>
<li>Unterstützung: Er unterstützt den Verantwortlichen bei Betroffenenrechten (Auskunft, Export der Kundenakte, Löschung auf Antrag), bei Meldungen nach Art. 33/34 und bei Datenschutz-Folgenabschätzungen.</li>
<li>Meldung: Verletzungen des Schutzes personenbezogener Daten meldet er unverzüglich, spätestens innerhalb von 24 Stunden nach Kenntnis.</li>
<li>Nachweise und Kontrollen: Er stellt die zum Nachweis erforderlichen Informationen bereit und ermöglicht Überprüfungen nach angemessener Vorankündigung.</li></ul>
<h3>5. Unterauftragsverarbeiter</h3>
<p>Der Verantwortliche genehmigt: Render Services, Inc. (Hosting von Anwendung, Datenbank und Dateien, Rechenzentrum Frankfurt am Main, EU; Standardvertragsklauseln) sowie bei kostenpflichtigen Tarifen Stripe Payments Europe, Ltd. (Zahlungsabwicklung; nur Vertragsdaten des Verantwortlichen). Über beabsichtigte Änderungen informiert der Auftragsverarbeiter mindestens vier Wochen im Voraus; der Verantwortliche kann aus wichtigem datenschutzrechtlichem Grund widersprechen.</p>
<h3>6. Ort der Verarbeitung</h3>
<p>Die Verarbeitung findet in der Europäischen Union statt. Eine Übermittlung in Drittländer erfolgt nur unter den Voraussetzungen der Art. 44 ff. DSGVO.</p>
<h3>7. Rückgabe und Löschung</h3>
<p>Nach Ende des Nutzungsvertrags kann der Verantwortliche seine Daten exportieren. Der Auftragsverarbeiter löscht die Daten 30 Tage nach Vertragsende, soweit keine gesetzliche Aufbewahrungspflicht besteht, und bestätigt die Löschung auf Anfrage.</p>
<h3>Anlage — Technische und organisatorische Maßnahmen (Art. 32 DSGVO)</h3>
<ul><li><b>Vertraulichkeit:</b> Mandantentrennung auf Datenbankebene (Row-Level Security, die Anwendung arbeitet ohne Superuser-Rechte); rollenbasierte Berechtigungen mit Einschränkung auf eigene Kunden; Zwei-Faktor-Anmeldung, vom Verantwortlichen erzwingbar; Passwörter als bcrypt-Hash; Sitzungen in HttpOnly-, Secure- und SameSite-Cookies, jederzeit widerrufbar („überall abmelden“); optionale IP-Freigabeliste.</li>
<li><b>Verschlüsselung:</b> Transport ausschließlich über TLS; Dokumente und Zugangsdaten zu Postfächern und Schnittstellen mit AES-256-GCM verschlüsselt gespeichert; Dokumente nur über kurzlebige signierte Links abrufbar.</li>
<li><b>Integrität:</b> Jede Änderung an Fristen, Status und Rechten wird mit Person und Zeitpunkt protokolliert; Exporte, Massenansichten und fehlgeschlagene Anmeldungen im Zugriffsprotokoll; Daten werden nicht gelöscht, sondern ausgeblendet (außer bei Löschung auf Antrag).</li>
<li><b>Verfügbarkeit und Belastbarkeit:</b> Tägliche Sicherungen mit geprüfter Wiederherstellung; Überwachung von Erreichbarkeit und geplanten Aufgaben mit Alarmierung; Begrenzung von Anfragen bei Anmeldung, Passwort-Rücksetzung, Einladungen und Exporten.</li>
<li><b>Datenminimierung:</b> Vom Posteingang werden vollständige Inhalte nur zu zugeordneten Vorgängen gespeichert, sonst Kopfzeilen und Ausschnitt; einstellbare Löschfristen.</li></ul>
<p class="mt4">Abgeschlossen durch Bestätigung in der Anwendung${x.avv_accepted_at ? ' am ' + fmtDate(x.avv_accepted_at) : ''}.</p>`)}</div>`;
}

/** Opens a print window with the given legal markup. */
export function printLegal(titleText, el) {
  const w = window.open('', '_blank');
  if (!w || !el) return;
  w.document.write('<!doctype html><html lang="de"><head><meta charset="utf-8"><title>' + titleText.replace(/</g, '&lt;') + '</title>' +
    '<style>body{font:14px/1.65 Georgia,serif;margin:22mm 20mm;color:#111}h2{font-size:18px}h3{font-size:15px;margin-top:18px}.ph{background:#fff4cf}ul{padding-left:20px}</style></head><body>' +
    el.innerHTML + '</body></html>');
  w.document.close(); w.focus(); w.print();
}
on('legal-print', () => printLegal(document.title, document.getElementById('avv-text')));
