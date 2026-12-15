import type { Language } from "./types";

export type Lang = "de" | "en";
export type Vars = Record<string, string | number>;
export type T = (key: string, vars?: Vars) => string;

const en = {
  "app.tagline": "Your documents, searchable",

  "sidebar.title": "My documents",
  "sidebar.add": "Add documents",
  "sidebar.empty": "Nothing here yet. Add a manual, a letter or a spreadsheet to get started.",

  "kind.pdf": "PDF",
  "kind.docx": "Word document",
  "kind.xlsx": "Excel spreadsheet",
  "kind.pptx": "PowerPoint presentation",
  "kind.image": "Image",
  "kind.text": "Text file",

  "doc.count.pdf.one": "1 page",
  "doc.count.pdf.other": "{n} pages",
  "doc.count.pptx.one": "1 slide",
  "doc.count.pptx.other": "{n} slides",
  "doc.count.xlsx.one": "1 sheet",
  "doc.count.xlsx.other": "{n} sheets",
  "doc.status.queued": "Waiting…",
  "doc.status.processing": "Reading… {pct}\u00a0%",
  "doc.error.encrypted": "Protected with a password. Remove the password, then add the file again.",
  "doc.error.unreadable": "This file is damaged, or it isn't the kind of file its name suggests.",
  "doc.error.empty": "No readable text was found in this file.",
  "doc.error.internal": "Something went wrong while reading this file. Remove it and add it again.",
  "doc.remove": "Remove",
  "doc.remove.label": "Remove {name}",
  "doc.remove.confirm": "Remove “{name}” from Fundus? The file on your computer is not deleted.",
  "doc.remove.failed": "“{name}” could not be removed. Try again.",

  "drop.title": "Drop the files to add them",
  "drop.hint": "PDF, Word, Excel, PowerPoint, text files and pictures",

  "upload.uploading": "Adding {n} files…",
  "upload.uploading.one": "Adding 1 file…",
  "upload.duplicate": "“{name}” is already in your documents.",
  "upload.unsupported": "“{name}” can't be read by Fundus. It reads PDF, Word, Excel, PowerPoint, text files and pictures.",
  "upload.failed": "The files could not be added. Try again.",

  "query.label": "Search your documents or ask a question",
  "query.placeholder": "For example: change a tire",
  "query.search": "Search",
  "query.ask": "Ask",
  "query.ask.title": "Get an answer written by AI, with the pages it is based on",

  "results.count.one": "Found in 1 place",
  "results.count.other": "Found in {n} places",
  "results.none": "Nothing found for “{q}”. Try other or fewer words — or ask it as a question.",
  "results.searching": "Searching…",
  "results.failed": "The search didn't work. Try again.",

  "empty.title": "Find anything in your documents",
  "empty.step1.title": "Add your documents",
  "empty.step1.body": "Manuals, letters, spreadsheets, photos of pages. Drag them into this window, or use “Add documents” on the left.",
  "empty.step2.title": "Search",
  "empty.step2.body": "Type a few words. Fundus shows the pages where they appear, including pages that say the same thing in other words.",
  "empty.step3.title": "Ask",
  "empty.step3.body": "Ask a question in your own words and get an answer, with the pages it comes from. This needs an AI service, which you can connect in Settings.",
  "empty.privacy": "Your documents stay on this computer.",

  "chat.new": "New conversation",
  "chat.you": "You",
  "chat.thinking": "Reading the matching pages…",
  "chat.sources": "Based on",
  "chat.cite": "Show source {n}",
  "chat.error.no_key": "No AI service is connected yet. Connect one in Settings.",
  "chat.error.no_provider": "No AI service is connected yet. Connect one in Settings.",
  "chat.error.auth": "The AI service did not accept your key. Check the key in Settings.",
  "chat.error.rate_limit": "The AI service is busy right now. Try again in a minute.",
  "chat.error.provider": "The AI service couldn't answer this time. Try again in a moment.",
  "chat.error.network": "There is no connection to the internet. Check your connection and try again.",
  "chat.error.model": "The chosen model isn't available with your key. Pick another model in Settings.",
  "chat.error.refusal": "The AI service declined to answer this question. Try asking it differently.",
  "chat.openSettings": "Open Settings",

  "askinfo.title": "Ask questions in your own words",
  "askinfo.body": "Fundus can answer questions about your documents with the help of an AI service — Claude or ChatGPT. For that you need a personal key from the service. Searching keeps working without it.",
  "askinfo.privacy": "Your documents stay on this computer. Only your question and the passages that match it are sent to the AI service.",
  "askinfo.go": "Set it up in Settings",

  "viewer.close": "Close",
  "viewer.open": "Open original",
  "viewer.prev": "Previous page",
  "viewer.next": "Next page",
  "viewer.pageOf": "Page {n} of {total}",
  "viewer.loading": "Loading the page…",
  "viewer.failed": "This page can't be shown here. Use “Open original” instead.",
  "viewer.passage": "Matching passage",

  "loc.page": "Page {n}",
  "loc.slide": "Slide {n}",
  "loc.sheet": "Sheet: {name}",

  "settings.open": "Settings",
  "settings.title": "Settings",
  "settings.ai.title": "AI service for questions",
  "settings.ai.intro": "Searching works without this. To ask questions in your own words, connect one AI service.",
  "settings.provider.anthropic": "Claude",
  "settings.provider.anthropic.by": "by Anthropic",
  "settings.provider.openai": "ChatGPT",
  "settings.provider.openai.by": "by OpenAI",
  "settings.key.label": "Key for {provider}",
  "settings.key.explain": "A key works like a password: it lets Fundus use the AI service with your account. The service charges a few cents per question.",
  "settings.key.where.anthropic": "You can create one at console.anthropic.com, under “API keys”.",
  "settings.key.where.openai": "You can create one at platform.openai.com, under “API keys”.",
  "settings.key.placeholder": "Paste your key here",
  "settings.key.stored": "A key is saved. Paste a new one to replace it.",
  "settings.key.save": "Save and check",
  "settings.key.checking": "Checking…",
  "settings.key.ok": "The key works and has been saved.",
  "settings.key.error.no_provider": "Choose Claude or ChatGPT first.",
  "settings.key.error.no_key": "Paste your key into the field first.",
  "settings.key.error.auth": "The service did not accept this key. Check that you copied all of it.",
  "settings.key.error.model": "The key works, but the service offers no model Fundus can use with it.",
  "settings.key.error.rate_limit": "The service is busy right now. Try again in a minute.",
  "settings.key.error.network": "Fundus couldn't reach the service. Check your internet connection.",
  "settings.key.error.refusal": "The service did not accept this key. Check that you copied all of it.",
  "settings.key.error.provider": "The key couldn't be checked right now. Try again in a moment.",
  "settings.key.remove": "Remove key",
  "settings.key.removed": "The key has been removed.",
  "settings.model.label": "Model",
  "settings.model.recommended": "{model} (recommended)",
  "settings.model.hint": "If you're not sure, keep the recommended one.",
  "settings.language.label": "Language",
  "settings.language.auto": "Automatic",
  "settings.privacy": "Your documents stay on this computer. When you ask a question, only the question and the passages that match it are sent to the AI service you chose.",
  "settings.done": "Done",
  "settings.failed": "The setting could not be saved. Try again.",

  "unauth.title": "Please restart Fundus",
  "unauth.body": "The connection to Fundus has expired. Close this window and open Fundus again.",
  "offline": "Fundus isn't responding. If this keeps happening, restart the app.",

  "common.cancel": "Cancel",
  "common.dismiss": "Dismiss",
  "common.close": "Close",

  "tabs.results": "Search results",
  "tabs.chat": "Conversation",
  "home.title": "What are you looking for?",
  "home.docs.one": "1 document is ready to be searched.",
  "home.docs.other": "{n} documents are ready to be searched.",
  "home.hint": "Type a few words above and press Search. Or ask a question in your own words and press Ask.",
  "home.reading": "Fundus is still reading some documents. You can already search everything that is done.",
};

const de: typeof en = {
  "app.tagline": "Ihre Dokumente, durchsuchbar",

  "sidebar.title": "Meine Dokumente",
  "sidebar.add": "Dokumente hinzufügen",
  "sidebar.empty": "Noch nichts da. Fügen Sie eine Anleitung, einen Brief oder eine Tabelle hinzu.",

  "kind.pdf": "PDF",
  "kind.docx": "Word-Dokument",
  "kind.xlsx": "Excel-Tabelle",
  "kind.pptx": "PowerPoint-Präsentation",
  "kind.image": "Bild",
  "kind.text": "Textdatei",

  "doc.count.pdf.one": "1 Seite",
  "doc.count.pdf.other": "{n} Seiten",
  "doc.count.pptx.one": "1 Folie",
  "doc.count.pptx.other": "{n} Folien",
  "doc.count.xlsx.one": "1 Tabellenblatt",
  "doc.count.xlsx.other": "{n} Tabellenblätter",
  "doc.status.queued": "Wartet…",
  "doc.status.processing": "Wird gelesen… {pct}\u00a0%",
  "doc.error.encrypted": "Mit einem Passwort geschützt. Entfernen Sie das Passwort und fügen Sie die Datei erneut hinzu.",
  "doc.error.unreadable": "Diese Datei ist beschädigt oder nicht die Art Datei, die ihr Name verspricht.",
  "doc.error.empty": "In dieser Datei wurde kein lesbarer Text gefunden.",
  "doc.error.internal": "Beim Lesen dieser Datei ist etwas schiefgegangen. Entfernen Sie sie und fügen Sie sie erneut hinzu.",
  "doc.remove": "Entfernen",
  "doc.remove.label": "{name} entfernen",
  "doc.remove.confirm": "„{name}“ aus Fundus entfernen? Die Datei auf Ihrem Computer wird nicht gelöscht.",
  "doc.remove.failed": "„{name}“ konnte nicht entfernt werden. Versuchen Sie es noch einmal.",

  "drop.title": "Loslassen, um die Dateien hinzuzufügen",
  "drop.hint": "PDF, Word, Excel, PowerPoint, Textdateien und Bilder",

  "upload.uploading": "{n} Dateien werden hinzugefügt…",
  "upload.uploading.one": "1 Datei wird hinzugefügt…",
  "upload.duplicate": "„{name}“ ist bereits in Ihren Dokumenten.",
  "upload.unsupported": "„{name}“ kann Fundus nicht lesen. Fundus liest PDF, Word, Excel, PowerPoint, Textdateien und Bilder.",
  "upload.failed": "Die Dateien konnten nicht hinzugefügt werden. Versuchen Sie es noch einmal.",

  "query.label": "Dokumente durchsuchen oder eine Frage stellen",
  "query.placeholder": "Zum Beispiel: Reifen wechseln",
  "query.search": "Suchen",
  "query.ask": "Fragen",
  "query.ask.title": "Eine Antwort von der KI erhalten, mit den Seiten, auf denen sie beruht",

  "results.count.one": "An 1 Stelle gefunden",
  "results.count.other": "An {n} Stellen gefunden",
  "results.none": "Nichts gefunden für „{q}“. Versuchen Sie andere oder weniger Wörter – oder stellen Sie es als Frage.",
  "results.searching": "Suche läuft…",
  "results.failed": "Die Suche hat nicht funktioniert. Versuchen Sie es noch einmal.",

  "empty.title": "Alles in Ihren Dokumenten finden",
  "empty.step1.title": "Dokumente hinzufügen",
  "empty.step1.body": "Bedienungsanleitungen, Briefe, Tabellen, Fotos von Seiten. Ziehen Sie sie in dieses Fenster oder nutzen Sie links „Dokumente hinzufügen“.",
  "empty.step2.title": "Suchen",
  "empty.step2.body": "Geben Sie ein paar Wörter ein. Fundus zeigt die Seiten, auf denen sie vorkommen – auch Seiten, die dasselbe mit anderen Worten sagen.",
  "empty.step3.title": "Fragen",
  "empty.step3.body": "Stellen Sie eine Frage in eigenen Worten und erhalten Sie eine Antwort mit den Seiten, aus denen sie stammt. Dafür brauchen Sie einen KI-Dienst, den Sie in den Einstellungen verbinden.",
  "empty.privacy": "Ihre Dokumente bleiben auf diesem Computer.",

  "chat.new": "Neues Gespräch",
  "chat.you": "Sie",
  "chat.thinking": "Die passenden Seiten werden gelesen…",
  "chat.sources": "Grundlage",
  "chat.cite": "Quelle {n} anzeigen",
  "chat.error.no_key": "Es ist noch kein KI-Dienst verbunden. Verbinden Sie einen in den Einstellungen.",
  "chat.error.no_provider": "Es ist noch kein KI-Dienst verbunden. Verbinden Sie einen in den Einstellungen.",
  "chat.error.auth": "Der KI-Dienst hat Ihren Schlüssel nicht angenommen. Prüfen Sie den Schlüssel in den Einstellungen.",
  "chat.error.rate_limit": "Der KI-Dienst ist gerade ausgelastet. Versuchen Sie es in einer Minute noch einmal.",
  "chat.error.provider": "Der KI-Dienst konnte diesmal nicht antworten. Versuchen Sie es gleich noch einmal.",
  "chat.error.network": "Es besteht keine Verbindung zum Internet. Prüfen Sie die Verbindung und versuchen Sie es noch einmal.",
  "chat.error.model": "Das gewählte Modell ist mit Ihrem Schlüssel nicht verfügbar. Wählen Sie in den Einstellungen ein anderes.",
  "chat.error.refusal": "Der KI-Dienst wollte diese Frage nicht beantworten. Versuchen Sie es mit einer anderen Formulierung.",
  "chat.openSettings": "Einstellungen öffnen",

  "askinfo.title": "Fragen in eigenen Worten stellen",
  "askinfo.body": "Fundus kann Fragen zu Ihren Dokumenten mit Hilfe eines KI-Dienstes beantworten – Claude oder ChatGPT. Dafür brauchen Sie einen persönlichen Schlüssel des Dienstes. Die Suche funktioniert auch ohne.",
  "askinfo.privacy": "Ihre Dokumente bleiben auf diesem Computer. Nur Ihre Frage und die passenden Textstellen werden an den KI-Dienst geschickt.",
  "askinfo.go": "In den Einstellungen einrichten",

  "viewer.close": "Schließen",
  "viewer.open": "Original öffnen",
  "viewer.prev": "Vorherige Seite",
  "viewer.next": "Nächste Seite",
  "viewer.pageOf": "Seite {n} von {total}",
  "viewer.loading": "Seite wird geladen…",
  "viewer.failed": "Diese Seite kann hier nicht angezeigt werden. Nutzen Sie „Original öffnen“.",
  "viewer.passage": "Passende Textstelle",

  "loc.page": "Seite {n}",
  "loc.slide": "Folie {n}",
  "loc.sheet": "Tabelle: {name}",

  "settings.open": "Einstellungen",
  "settings.title": "Einstellungen",
  "settings.ai.title": "KI-Dienst für Fragen",
  "settings.ai.intro": "Die Suche funktioniert auch ohne. Um Fragen in eigenen Worten zu stellen, verbinden Sie einen KI-Dienst.",
  "settings.provider.anthropic": "Claude",
  "settings.provider.anthropic.by": "von Anthropic",
  "settings.provider.openai": "ChatGPT",
  "settings.provider.openai.by": "von OpenAI",
  "settings.key.label": "Schlüssel für {provider}",
  "settings.key.explain": "Ein Schlüssel funktioniert wie ein Passwort: Damit nutzt Fundus den KI-Dienst über Ihr Konto. Der Dienst berechnet wenige Cent pro Frage.",
  "settings.key.where.anthropic": "Sie können ihn auf console.anthropic.com unter „API keys“ erstellen.",
  "settings.key.where.openai": "Sie können ihn auf platform.openai.com unter „API keys“ erstellen.",
  "settings.key.placeholder": "Schlüssel hier einfügen",
  "settings.key.stored": "Ein Schlüssel ist gespeichert. Fügen Sie einen neuen ein, um ihn zu ersetzen.",
  "settings.key.save": "Speichern und prüfen",
  "settings.key.checking": "Wird geprüft…",
  "settings.key.ok": "Der Schlüssel funktioniert und ist gespeichert.",
  "settings.key.error.no_provider": "Wählen Sie zuerst Claude oder ChatGPT.",
  "settings.key.error.no_key": "Fügen Sie zuerst Ihren Schlüssel in das Feld ein.",
  "settings.key.error.auth": "Der Dienst hat diesen Schlüssel nicht angenommen. Prüfen Sie, ob Sie ihn vollständig kopiert haben.",
  "settings.key.error.model": "Der Schlüssel funktioniert, aber der Dienst bietet damit kein Modell, das Fundus nutzen kann.",
  "settings.key.error.rate_limit": "Der Dienst ist gerade ausgelastet. Versuchen Sie es in einer Minute noch einmal.",
  "settings.key.error.network": "Fundus konnte den Dienst nicht erreichen. Prüfen Sie Ihre Internetverbindung.",
  "settings.key.error.refusal": "Der Dienst hat diesen Schlüssel nicht angenommen. Prüfen Sie, ob Sie ihn vollständig kopiert haben.",
  "settings.key.error.provider": "Der Schlüssel konnte gerade nicht geprüft werden. Versuchen Sie es gleich noch einmal.",
  "settings.key.remove": "Schlüssel entfernen",
  "settings.key.removed": "Der Schlüssel wurde entfernt.",
  "settings.model.label": "Modell",
  "settings.model.recommended": "{model} (empfohlen)",
  "settings.model.hint": "Wenn Sie unsicher sind, behalten Sie das empfohlene.",
  "settings.language.label": "Sprache",
  "settings.language.auto": "Automatisch",
  "settings.privacy": "Ihre Dokumente bleiben auf diesem Computer. Wenn Sie eine Frage stellen, werden nur die Frage und die passenden Textstellen an den gewählten KI-Dienst geschickt.",
  "settings.done": "Fertig",
  "settings.failed": "Die Einstellung konnte nicht gespeichert werden. Versuchen Sie es noch einmal.",

  "unauth.title": "Bitte starten Sie Fundus neu",
  "unauth.body": "Die Verbindung zu Fundus ist abgelaufen. Schließen Sie dieses Fenster und öffnen Sie Fundus erneut.",
  "offline": "Fundus antwortet nicht. Wenn das so bleibt, starten Sie die App neu.",

  "common.cancel": "Abbrechen",
  "common.dismiss": "Ausblenden",
  "common.close": "Schließen",

  "tabs.results": "Suchergebnisse",
  "tabs.chat": "Gespräch",
  "home.title": "Wonach suchen Sie?",
  "home.docs.one": "1 Dokument ist durchsuchbar.",
  "home.docs.other": "{n} Dokumente sind durchsuchbar.",
  "home.hint": "Geben Sie oben ein paar Wörter ein und drücken Sie „Suchen“. Oder stellen Sie eine Frage in eigenen Worten und drücken Sie „Fragen“.",
  "home.reading": "Fundus liest noch einige Dokumente. Alles Fertige können Sie schon durchsuchen.",
};

export const dictionaries: Record<Lang, Record<string, string>> = { en, de };

export function resolveLanguage(setting: Language, navigatorLanguage: string | undefined): Lang {
  if (setting === "de" || setting === "en") return setting;
  return navigatorLanguage?.toLowerCase().startsWith("de") ? "de" : "en";
}

export function createT(lang: Lang, dicts: Record<string, Record<string, string>> = dictionaries): T {
  return (key, vars) => {
    const template = dicts[lang]?.[key] ?? dicts.en?.[key] ?? key;
    if (!vars) return template;
    return template.replace(/\{(\w+)\}/g, (whole, name: string) =>
      name in vars ? String(vars[name]) : whole,
    );
  };
}

/** Picks the ".one" or ".other" variant of a key. */
export function plural(t: T, key: string, n: number, vars: Vars = {}): string {
  return t(`${key}.${n === 1 ? "one" : "other"}`, { n, ...vars });
}
