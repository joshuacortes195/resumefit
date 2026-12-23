import { isMainThread, parentPort, workerData } from "node:worker_threads";
import { readPages } from "./pdf-read.mjs";

// this file is started by itself in a side thread, where a pdf built to take forever can be stopped without stopping anything else.
// it reads the one pdf it was handed and reports back what it found
if (!isMainThread && workerData?.task === "pdf-pages") {
  const say = (message) => parentPort?.postMessage(message);
  const reason = (error) => String(error?.message ?? error).slice(0, 300);
  // the pdf library is loaded from where the main thread found it on disk
  Promise.all([import(/* webpackIgnore: true */ /* turbopackIgnore: true */ workerData.unpdfUrl), import(/* webpackIgnore: true */ /* turbopackIgnore: true */ workerData.pdfjsUrl)]).then(
    ([unpdf, pdfjs]) =>
      readPages(workerData.bytes, { getDocumentProxy: unpdf.getDocumentProxy, OPS: pdfjs.OPS }, workerData.maxPages).then(
        (result) => say({ result }),
        (error) => say({ crashed: reason(error) }),
      ),
    (error) => say({ unavailable: reason(error) }),
  );
}
