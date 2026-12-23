import { checkFile, FileError, MAX_PDF_PAGES } from "@/lib/files/shared";
import { cutNetwork } from "@/lib/guest/cut-network";
import { GuestError, runGuestScan, type GuestInput, type GuestReader, type GuestResult } from "@/lib/guest/scan";

// the guest scan runs in here, in a worker inside the person's own browser. nothing in this file talks to a server,
// and a file built to never finish only ties this worker up, which the page then stops

// what the page hears back
export type GuestReply = { state: "started" } | { state: "scoring" } | { state: "done"; result: GuestResult } | { state: "problem"; message: string } | { state: "unavailable" };

// the few parts of the worker's own world used here
const here = self as unknown as { onmessage: ((event: MessageEvent<GuestInput>) => void) | null; postMessage: (reply: GuestReply) => void };

// loads the reader a file needs. the pdf library is big, so it only comes down once someone drops a pdf
async function loadReader(bytes: Uint8Array): Promise<GuestReader> {
  if (checkFile(bytes) === "docx") return (await import("@/lib/files/docx")).readDocx;
  const [unpdf, pdfjs, { readPages }, { pagesToFile }] = await Promise.all([import("unpdf"), import("unpdf/pdfjs"), import("@/lib/files/pdf-read.mjs"), import("@/lib/files/pdf-layout")]);
  // makes the library load its own parts now, while it still can
  await unpdf.getResolvedPDFJS();
  const library = {
    // no fonts are put on a page here, the text is all we want
    getDocumentProxy: (data: Uint8Array) => unpdf.getDocumentProxy(data, { disableFontFace: true, useWorkerFetch: false }),
    OPS: (pdfjs as unknown as { OPS: Record<string, number> }).OPS,
  };
  return async (data, name) => pagesToFile(await readPages(data, library, MAX_PDF_PAGES), name);
}

// one scan per worker: load what it needs, go offline, read, score, answer
here.onmessage = async ({ data: input }) => {
  let read: GuestReader = async () => {
    throw new FileError("That file is empty.");
  };
  try {
    if (input.resume.kind === "file") read = await loadReader(input.resume.bytes);
  } catch (error) {
    // the file was turned away by its size or type, or the reader itself could not be downloaded
    return here.postMessage(error instanceof FileError ? { state: "problem", message: error.message } : { state: "unavailable" });
  }
  // before the resume is opened, so not even a file built to phone home has anything to phone with
  cutNetwork(self);
  here.postMessage({ state: "started" });
  try {
    here.postMessage({ state: "done", result: await runGuestScan(input, read, () => here.postMessage({ state: "scoring" })) });
  } catch (error) {
    here.postMessage({ state: "problem", message: error instanceof GuestError ? error.message : "Something went wrong while scoring. Try again, or paste the text instead." });
  }
};
