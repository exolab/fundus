import { createT } from "./i18n";
import type { AppStatus, Doc, PictureProgress } from "./types";
import { describingIds, finishNotice, needsFastPolling, progressLine, startRun, trackRun } from "./pictureProgress";

const de = createT("de");
const en = createT("en");
const norm = (s: string) => s.replace(/\s/g, " ");

const doc = (id: number, over: Partial<Doc> = {}): Doc => ({
  id, filename: `d${id}.pdf`, folder: "", kind: "pdf", size: 1, pages: 1, status: "ready", progress: 1, error: null,
  chunks: 1, added_at: "", pictures: 10, pictures_status: "none", pictures_done: 0, pictures_error: null, pictures_cost_usd: null, error_detail: null,
  ...over,
});

const progress = (over: Partial<PictureProgress> = {}): PictureProgress => ({
  active: true, done: 41, total: 215, documents: 1, current: "Handbuch_DOMINO.pdf", cost_usd: 0.019, ...over,
});

describe("progressLine", () => {
  it("says how far the AI is, with the file and the cost so far", () => {
    const l = progressLine(progress(), de, "de");
    expect(l.text).toBe("KI beschreibt Bilder … 41 von 215");
    expect(l.current).toBe("Handbuch_DOMINO.pdf");
    expect(l.cost).toBe("bisher 1,9 Cent");
    expect(l.queue).toBe("");
    expect(l.ratio).toBeCloseTo(41 / 215);
    expect(progressLine(progress(), en, "en").text).toBe("AI is describing pictures … 41 of 215");
  });

  it("mentions the queue only when more than one document waits", () => {
    expect(progressLine(progress({ documents: 3 }), de, "de").queue).toBe("3 Dokumente in der Warteschlange");
    expect(progressLine(progress({ documents: 3 }), en, "en").queue).toBe("3 documents in the queue");
  });

  it("copes with a run that has not started counting yet", () => {
    const l = progressLine(progress({ done: 0, total: 0, current: null }), de, "de");
    expect(l.ratio).toBe(0);
    expect(l.current).toBe("");
  });
});

describe("needsFastPolling", () => {
  const status = (busy: boolean, active: boolean): AppStatus => ({
    version: "x", documents: 1, chunks: 1, trash: 0, busy, pictures: progress({ active }),
  });

  it("polls fast while documents are read or pictures are described", () => {
    expect(needsFastPolling(status(true, false), [])).toBe(true);
    expect(needsFastPolling(status(false, true), [])).toBe(true);
    expect(needsFastPolling(status(false, false), [doc(1, { pictures_status: "queued" })])).toBe(true);
    expect(needsFastPolling(status(false, false), [doc(1, { status: "processing" })])).toBe(true);
    expect(needsFastPolling(status(false, false), [doc(1, { pictures_status: "done" })])).toBe(false);
  });

  it("tolerates a status without picture progress", () => {
    expect(needsFastPolling({ version: "x", documents: 0, chunks: 0, trash: 0, busy: false }, [])).toBe(false);
  });
});

describe("describingIds", () => {
  it("lists documents whose pictures are queued or being described", () => {
    const docs = [doc(1, { pictures_status: "queued" }), doc(2, { pictures_status: "processing" }), doc(3, { pictures_status: "done" }), doc(4, { pictures_status: "pending" })];
    expect(describingIds(docs)).toEqual([1, 2]);
  });
});

describe("finishNotice", () => {
  it("reports a finished run with the number of pictures and the cost", () => {
    const docs = [doc(1, { pictures_status: "done", pictures_done: 200, pictures_cost_usd: 0.09 }), doc(2, { pictures_status: "done", pictures_done: 15, pictures_cost_usd: 0.008 })];
    expect(finishNotice(docs, false, de, "de")).toEqual({ text: "Fertig: 215 Bilder beschrieben (9,8 Cent).", tone: "info" });
    expect(finishNotice(docs, false, en, "en").text).toBe("Done: 215 pictures described (9.8 cents).");
  });

  it("leaves out an unknown cost", () => {
    const docs = [doc(1, { pictures_status: "done", pictures_done: 1, pictures_cost_usd: null, error_detail: null })];
    expect(finishNotice(docs, false, de, "de").text).toBe("Fertig: 1 Bild beschrieben.");
  });

  it("says what went wrong when a document ended with an error", () => {
    const docs = [
      doc(1, { filename: "Handbuch.pdf", pictures_status: "error", pictures_error: "budget", pictures_done: 40, pictures_cost_usd: 0.019 }),
      doc(2, { filename: "Prospekt.pdf", pictures_status: "error", pictures_error: "budget" }),
      doc(3, { pictures_status: "done", pictures_done: 10, pictures_cost_usd: 0.005 }),
    ];
    const n = finishNotice(docs, false, de, "de");
    expect(n.tone).toBe("warn");
    expect(norm(n.text)).toMatch(/^Fertig: 50 Bilder beschrieben \(2,4 Cent\)\. Nicht alle Bilder konnten beschrieben werden\. „Handbuch\.pdf“: Das Monatslimit/);
    expect(n.text).toMatch(/\(und 1 weitere\)$/);
  });

  it("confirms a stop and explains how to continue", () => {
    const docs = [doc(1, { pictures_status: "skipped", pictures_done: 41 })];
    expect(finishNotice(docs, true, de, "de")).toEqual({
      text: "Angehalten – 41 Bilder sind beschrieben und durchsuchbar. Weiter geht es über „Bilder beschreiben“.",
      tone: "info",
    });
    expect(finishNotice([doc(1, { pictures_status: "skipped", pictures_done: 1 })], true, en, "en").text).toBe(
      "Stopped – 1 picture is described and searchable. Continue any time with “Describe pictures”.",
    );
  });
});

describe("trackRun", () => {
  const status = (active: boolean): AppStatus => ({ version: "x", documents: 1, chunks: 1, trash: 0, busy: false, pictures: progress({ active }) });

  it("starts watching when pictures are being described and collects the documents", () => {
    const r1 = trackRun(null, status(true), [doc(1, { pictures_status: "processing" }), doc(2, { pictures_status: "queued" })]);
    expect(r1.ended).toBeNull();
    expect(r1.run?.ids).toEqual([1, 2]);
    const r2 = trackRun(r1.run, status(true), [doc(1, { pictures_status: "done" }), doc(2, { pictures_status: "processing" }), doc(3, { pictures_status: "queued" })]);
    expect(r2.run?.ids).toEqual([1, 2, 3]);
  });

  it("ends a finished run and hands over its documents", () => {
    const run = { ids: [1], stopped: false, settle: null };
    const docs = [doc(1, { pictures_status: "done", pictures_done: 10 }), doc(2)];
    const r = trackRun(run, status(false), docs);
    expect(r.run).toBeNull();
    expect(r.ended?.map((d) => d.id)).toEqual([1]);
  });

  it("waits after a stop until the picture in hand is finished", () => {
    const stopped = { ids: [1], stopped: true, settle: null };
    const a = trackRun(stopped, status(false), [doc(1, { pictures_status: "skipped", pictures_done: 25 })]);
    expect(a.ended).toBeNull();
    const b = trackRun(a.run, status(false), [doc(1, { pictures_status: "skipped", pictures_done: 26 })]);
    expect(b.ended).toBeNull();
    const c = trackRun(b.run, status(false), [doc(1, { pictures_status: "skipped", pictures_done: 26 })]);
    expect(c.ended?.[0].pictures_done).toBe(26);
  });

  it("announces a run started from the app even if it finished before it was ever seen running", () => {
    const run = startRun(null, [7]);
    const r = trackRun(run, status(false), [doc(7, { pictures_status: "error", pictures_error: "budget", pictures_done: 3 })]);
    expect(r.ended?.map((d) => d.id)).toEqual([7]);
  });

  it("does nothing when no run is going on", () => {
    expect(trackRun(null, status(false), [doc(1, { pictures_status: "done" })])).toEqual({ run: null, ended: null });
  });
});
