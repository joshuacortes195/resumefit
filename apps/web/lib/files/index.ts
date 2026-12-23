import { readDocx } from "./docx";
import { readPdf } from "./pdf";
import { safeErrorText } from "@/lib/log";
import { checkFile, DAMAGED, FileError, MAX_FILE_BYTES, tidyFileText, TOO_LARGE, type ExtractedFile } from "./shared";

export { FileError, MAX_FILE_BYTES, MAX_RESUME_CHARS, sniffFileType, type ExtractedFile } from "./shared";

// the bytes of an upload, checked against the size limit before any of it is read into memory
export async function uploadBytes(file: File): Promise<Uint8Array> {
  if (file.size > MAX_FILE_BYTES) throw new FileError(TOO_LARGE);
  return new Uint8Array(await file.arrayBuffer());
}

// reads an uploaded resume, pdf or docx, into text plus layout details
export async function readResumeFile(bytes: Uint8Array, fileName: string | null): Promise<ExtractedFile> {
  const type = checkFile(bytes);
  try {
    const read = await (type === "pdf" ? readPdf(bytes, fileName) : readDocx(bytes, fileName));
    return { ...read, text: tidyFileText(read.text) };
  } catch (error) {
    if (error instanceof FileError) throw error;
    // a damaged or odd file can trip the readers in ways we did not plan for. the detail goes to the server log, the person gets a plain message
    console.error(`could not read an uploaded ${type}: ${safeErrorText(error, "unknown error")}`);
    throw new FileError(DAMAGED);
  }
}
