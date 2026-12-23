import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { getDocumentProxy } from "unpdf";
import { safeErrorText } from "@/lib/log";
import { pagesToFile } from "./pdf-layout";
import { readPages, type PdfLibrary, type PdfPages } from "./pdf-read.mjs";
import { FileError, MAX_PDF_PAGES, SIDE_THREAD_MS, TOO_HEAVY, type ExtractedFile } from "./shared";

// how much memory a pdf gets before it is given up on
const SIDE_THREAD_MB = 512;

// the side thread could not be started or could not load what it needs, which is our problem and not the file's
class SideThreadDown extends Error {}

// where the page reader and the pdf library sit on disk, so a side thread can load them by itself. looked for once
let sideFiles: { reader: string; unpdf: string; pdfjs: string } | null | undefined;
function findSideFiles(): { reader: string; unpdf: string; pdfjs: string } | null {
  if (sideFiles !== undefined) return sideFiles;
  sideFiles = null;
  try {
    // the paths below are worked out while the app runs, so the build is told not to follow them
    const here = /* turbopackIgnore: true */ process.cwd();
    // the app can be started from its own folder or from the repo root
    const reader = [path.join(/* turbopackIgnore: true */ here, "lib", "files", "pdf-pages.mjs"), path.join(/* turbopackIgnore: true */ here, "apps", "web", "lib", "files", "pdf-pages.mjs")].find((file) => existsSync(file));
    // the library sits next to the app, or in the shared store one or two folders up
    const folders = [here, path.join(/* turbopackIgnore: true */ here, "apps", "web"), path.join(/* turbopackIgnore: true */ here, ".."), path.join(/* turbopackIgnore: true */ here, "..", "..")].flatMap((root) => {
      const modules = path.join(/* turbopackIgnore: true */ root, "node_modules");
      const store = path.join(/* turbopackIgnore: true */ modules, ".pnpm");
      const stored = existsSync(store) ? readdirSync(store).filter((name) => name.startsWith("unpdf@")).map((name) => path.join(/* turbopackIgnore: true */ store, name, "node_modules", "unpdf", "dist")) : [];
      return [path.join(/* turbopackIgnore: true */ modules, "unpdf", "dist"), ...stored];
    });
    const dist = folders.find((folder) => existsSync(path.join(/* turbopackIgnore: true */ folder, "index.mjs")) && existsSync(path.join(/* turbopackIgnore: true */ folder, "pdfjs.mjs")));
    if (reader && dist) sideFiles = { reader, unpdf: pathToFileURL(path.join(/* turbopackIgnore: true */ dist, "index.mjs")).href, pdfjs: pathToFileURL(path.join(/* turbopackIgnore: true */ dist, "pdfjs.mjs")).href };
  } catch {
    // not being able to look just means reading in the app itself
  }
  return sideFiles;
}

// reads the pages in a side thread. the pdf library does its work in one long go that nothing in the same thread can interrupt,
// so this is the only way to put a time limit and a memory limit on a file built to need hours and gigabytes
function inSideThread(bytes: Uint8Array, files: { reader: string; unpdf: string; pdfjs: string }): Promise<PdfPages> {
  return new Promise((resolve, reject) => {
    let worker: Worker;
    try {
      worker = new Worker(/* turbopackIgnore: true */ files.reader, {
        workerData: { task: "pdf-pages", bytes, unpdfUrl: files.unpdf, pdfjsUrl: files.pdfjs, maxPages: MAX_PDF_PAGES },
        resourceLimits: { maxOldGenerationSizeMb: SIDE_THREAD_MB },
      });
    } catch (error) {
      return reject(new SideThreadDown(safeErrorText(error, "could not start")));
    }
    let settled = false;
    // whatever happens first decides it, and the thread is always stopped afterwards
    const finish = (act: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate();
      act();
    };
    const timer = setTimeout(() => finish(() => reject(new FileError(TOO_HEAVY))), SIDE_THREAD_MS);
    worker.on("message", (message: { result?: PdfPages; crashed?: string; unavailable?: string }) =>
      finish(() => {
        if (message.result) resolve(message.result);
        // the library gave up on the file, which is the file's problem
        else if (message.crashed !== undefined) reject(new Error(message.crashed));
        else reject(new SideThreadDown(message.unavailable ?? "could not load"));
      }),
    );
    // running out of its memory allowance is the file's doing, anything else is ours
    worker.on("error", (error: NodeJS.ErrnoException) => finish(() => reject(error.code === "ERR_WORKER_OUT_OF_MEMORY" ? new FileError(TOO_HEAVY) : new SideThreadDown(safeErrorText(error, "stopped")))));
    worker.on("exit", () => finish(() => reject(new SideThreadDown("stopped without an answer"))));
  });
}

// so the note about reading without a side thread is written once, not on every upload
let warned = false;

// the raw facts off every page, read in a side thread when one can be started and in the app itself when not
async function pagesOf(bytes: Uint8Array): Promise<PdfPages> {
  const files = findSideFiles();
  let why = "its files were not found";
  if (files) {
    try {
      return await inSideThread(bytes, files);
    } catch (error) {
      if (!(error instanceof SideThreadDown)) throw error;
      why = error.message;
    }
  }
  if (!warned) console.error(`pdfs are being read without a side thread, so without a time limit: ${why}`);
  warned = true;
  const { OPS } = (await import("unpdf/pdfjs")) as unknown as { OPS: PdfLibrary["OPS"] };
  return readPages(bytes, { getDocumentProxy, OPS }, MAX_PDF_PAGES);
}

// reads the text and layout details out of a pdf
export async function readPdf(bytes: Uint8Array, fileName: string | null): Promise<ExtractedFile> {
  return pagesToFile(await pagesOf(bytes), fileName);
}
