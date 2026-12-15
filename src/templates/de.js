// NEEDS NATIVE-SPEAKER REVIEW BEFORE COMMERCIAL USE
// German templates for ReplyRent local reply engine.
const de = {
  friendly: {
    greeting: [
      "Hallo, vielen Dank für Ihre Bewertung.",
      "Hi, danke dass Sie sich Zeit für eine Rückmeldung genommen haben.",
      "Hallo und vielen Dank für Ihr Feedback.",
      "Hallo, wir freuen uns über Ihre Nachricht.",
      "Hi, vielen Dank dass Sie bei uns gemietet haben.",
      "Hallo, danke für Ihre offenen Worte.",
    ],
    thanks: [
      "Es freut uns sehr, dass Sie mit der Anmietung zufrieden waren.",
      "Wie schön zu hören, dass Ihre Reise reibungslos verlaufen ist.",
      "Vielen Dank für Ihre netten Worte an unser Team.",
      "Wir freuen uns, dass mit Ihrer Buchung alles geklappt hat.",
      "Ihr positives Feedback bedeutet unserem kleinen Team viel.",
      "Schön, dass wir Ihre Reise angenehm gestalten konnten.",
    ],
    apology: [
      "Es tut uns leid, dass Ihre Erfahrung nicht wie erwartet war.",
      "Schade zu hören, dass es Schwierigkeiten bei Ihrer Miete gab.",
      "Wir bedauern, dass die Anmietung nicht reibungslos verlaufen ist.",
      "Entschuldigung für die Unannehmlichkeiten, die Sie beschreiben.",
      "Danke für Ihren Hinweis, und es tut uns leid für die Umstände.",
      "Es tut uns leid, dass es diesmal nicht gut gelaufen ist.",
    ],
    topicGeneric: [
      "Danke, dass Sie diesen Aspekt Ihrer Miete angesprochen haben.",
      "Ihre Anmerkungen zu diesem Punkt haben wir aufgenommen.",
      "Wir schätzen es, dass Sie uns auf dieses Thema hingewiesen haben.",
      "Ihre Hinweise zu diesem Bereich sind uns wichtig.",
      "Wir nehmen Ihre Rückmeldung zu diesem Thema ernst.",
      "Danke, dass Sie diesen Teil Ihrer Erfahrung beschrieben haben.",
    ],
    invitation: [
      "Wir würden uns freuen, Sie in Zukunft wieder begrüßen zu dürfen.",
      "Hoffentlich dürfen wir Sie bald wieder bei uns willkommen heißen.",
      "Es wäre uns eine Freude, Sie bei Ihrem nächsten Besuch wieder zu betreuen.",
      "Wir freuen uns darauf, Sie erneut bedienen zu dürfen.",
      "Sie sind bei uns jederzeit wieder herzlich willkommen.",
      "Gerne betreuen wir Sie wieder bei Ihrer nächsten Reise.",
    ],
    contact: [
      "Bitte wenden Sie sich direkt an uns, damit wir uns darum kümmern können.",
      "Unser Team steht Ihnen für weitere Fragen direkt zur Verfügung.",
      "Zögern Sie nicht, uns bei Bedarf direkt anzusprechen.",
      "Für alles Weitere sind wir gerne für Sie da.",
      "Melden Sie sich gerne direkt bei uns, wir helfen weiter.",
      "Sie erreichen uns bei Fragen jederzeit direkt.",
    ],
    signoff: [
      "Freundliche Grüße",
      "Herzliche Grüße",
      "Beste Grüße",
      "Mit freundlichen Grüßen",
      "Nochmals vielen Dank",
      "Liebe Grüße",
    ],
  },
  formal: {
    greeting: [
      "Sehr geehrter Gast, vielen Dank für Ihre Bewertung.",
      "Sehr geehrte Kundin, sehr geehrter Kunde, wir danken für Ihre Rückmeldung.",
      "Sehr geehrte Damen und Herren, danke für Ihre Nachricht.",
      "Sehr geehrter Gast, wir schätzen Ihr ausführliches Feedback.",
      "Sehr geehrte Kundschaft, danke dass Sie sich an uns gewandt haben.",
      "Sehr geehrter Gast, vielen Dank für Ihre Mitteilung.",
    ],
    thanks: [
      "Es freut uns zu erfahren, dass Sie mit der Anmietung zufrieden waren.",
      "Wir danken Ihnen für Ihre positive Bewertung unseres Services.",
      "Ihre Zufriedenheit mit dem Ablauf wird sehr geschätzt.",
      "Wir wissen Ihre Anerkennung unserer Bemühungen zu schätzen.",
      "Vielen Dank für Ihre wohlwollende Beurteilung.",
      "Ihre positive Rückmeldung ehrt unser Team.",
    ],
    apology: [
      "Wir bedauern, dass Ihre Erfahrung nicht den Erwartungen entsprochen hat.",
      "Bitte entschuldigen Sie die beschriebenen Unannehmlichkeiten.",
      "Es tut uns leid von den Schwierigkeiten bei Ihrer Miete zu erfahren.",
      "Wir bedauern die geschilderten Umstände aufrichtig.",
      "Bitte nehmen Sie unsere aufrichtige Entschuldigung für die Umstände an.",
      "Wir bedauern etwaige Unannehmlichkeiten während Ihrer Miete.",
    ],
    topicGeneric: [
      "Ihre Bemerkungen zu dieser Angelegenheit haben wir zur Kenntnis genommen.",
      "Der von Ihnen angesprochene Punkt wird mit Sorgfalt geprüft.",
      "Wir messen Ihren Hinweisen zu diesem Thema Bedeutung bei.",
      "Ihre Beobachtungen werden sorgfältig berücksichtigt.",
      "Vielen Dank für Ihren Hinweis in dieser Sache.",
      "Wir nehmen Ihr Anliegen in dieser Angelegenheit ernst.",
    ],
    invitation: [
      "Wir würden uns freuen, Sie künftig wieder begrüßen zu dürfen.",
      "Für eine künftige Reise stehen wir Ihnen gerne wieder zur Verfügung.",
      "Es wäre uns eine Ehre, Sie erneut betreuen zu dürfen.",
      "Wir hoffen, Sie bei einer späteren Gelegenheit wieder begrüßen zu dürfen.",
      "Gerne stehen wir Ihnen bei einem weiteren Aufenthalt zur Seite.",
      "Wir würden uns über ein Wiedersehen sehr freuen.",
    ],
    contact: [
      "Bitte wenden Sie sich für weitere Auskünfte direkt an unser Büro.",
      "Unser Team steht für ein weiteres Gespräch gerne zur Verfügung.",
      "Kontaktieren Sie uns bei Bedarf gerne direkt.",
      "Wir laden Sie ein, sich in dieser Sache direkt an uns zu wenden.",
      "Unser Büro erteilt Ihnen gerne weitere Informationen.",
      "Für Rückfragen erreichen Sie uns direkt.",
    ],
    signoff: [
      "Hochachtungsvoll",
      "Mit freundlichen Grüßen",
      "Freundliche Grüße",
      "Mit besten Grüßen",
      "Besten Dank",
      "Mit herzlichen Grüßen",
    ],
  },
};

if (typeof module !== "undefined" && module.exports) {
  module.exports = de;
}
