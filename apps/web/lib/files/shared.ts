import type { LayoutMeta } from "@resumefit/scoring";
import { withoutNulls } from "@/lib/log";

// what we get out of an uploaded resume
export type ExtractedFile = {
  text: string;
  layout: LayoutMeta;
};

// a problem with the file that we can explain to the user
export class FileError extends Error {}

// biggest upload we accept. the host turns away any request over 4.5 MB before the app sees it,
// so the limit sits under that and people get our own message
export const MAX_FILE_BYTES = 4 * 1024 * 1024;

// what people are told when a file is turned away
export const TOO_LARGE = "That file is over 4 MB. Resumes are usually much smaller, try exporting it again.";
export const DAMAGED = "We could not read this file. It may be damaged. Save a fresh copy as PDF or DOCX and upload it again.";
export const TOO_HEAVY = "This PDF takes far more work to read than a resume should. Export a fresh copy from Word or Google Docs and upload that.";

// how long a pdf gets to be read before it is given up on. a real resume takes well under a second
export const SIDE_THREAD_MS = 10_000;

// works out the real file type from its first bytes, not from its name
export function sniffFileType(bytes: Uint8Array): "pdf" | "docx" | null {
  const start = String.fromCharCode(...bytes.slice(0, 5));
  if (start === "%PDF-") return "pdf";
  // docx files are zip archives, which start with PK
  if (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) return "docx";
  return null;
}

// checks an upload before anything opens it, and says which reader it needs.
// the type comes from the file's own bytes. its name and what the browser called it are never trusted
export function checkFile(bytes: Uint8Array): "pdf" | "docx" {
  if (bytes.byteLength === 0) throw new FileError("That file is empty.");
  if (bytes.byteLength > MAX_FILE_BYTES) throw new FileError(TOO_LARGE);
  const type = sniffFileType(bytes);
  if (!type) throw new FileError("We can only read PDF and DOCX files. Old .doc files need to be saved as .docx first.");
  return type;
}

// true for colors too pale to read on a white page, takes "#rrggbb", "rrggbb" or "rgb(r,g,b)"
export function isLightColor(color: string): boolean {
  let red: number;
  let green: number;
  let blue: number;
  const hex = color.match(/^#?([0-9a-f]{6})$/i)?.[1];
  if (hex) {
    red = parseInt(hex.slice(0, 2), 16);
    green = parseInt(hex.slice(2, 4), 16);
    blue = parseInt(hex.slice(4, 6), 16);
  } else {
    const parts = color.match(/[\d.]+/g)?.map(Number) ?? [];
    if (parts.length < 3) return false;
    [red = 0, green = 0, blue = 0] = parts;
  }
  // how bright the color looks to the eye, 0 is black and 1 is white
  const brightness = (0.2126 * red + 0.7152 * green + 0.0722 * blue) / 255;
  return brightness > 0.72;
}

// the value that shows up most in a list
export function mostCommon<T>(values: T[]): T | null {
  const counts = new Map<T, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  let best: T | null = null;
  let bestCount = 0;
  for (const [value, count] of counts) {
    if (count > bestCount) {
      best = value;
      bestCount = count;
    }
  }
  return best;
}

// the most resume text we keep from an upload, the same as the paste box allows.
// a real resume is a small part of this, anything past it is cut off so every later step gets text it can take
export const MAX_RESUME_CHARS = 60_000;

// more pages than any resume has. past this we stop reading, so a huge file cannot tie the server up
export const MAX_PDF_PAGES = 15;

// the most a word file may say it unpacks to, pictures and all. a tiny zip can hide gigabytes
export const MAX_UNPACKED_BYTES = 25 * 1024 * 1024;

// the most text we will unpack and read out of a word file. the text of a long resume is a few hundred KB,
// and reading it takes many times its size in memory
export const MAX_XML_BYTES = 5 * 1024 * 1024;

// the most tags one part of a word file may have. a two page resume has a few thousand
export const MAX_XML_TAGS = 250_000;

// a resume saved from word has a few dozen parts inside. thousands means it was built to waste memory
export const MAX_ZIP_ENTRIES = 1000;

// the names people give the rows of a skills section
const LIST_WORD = "(?:Languages|Frameworks|Libraries|Tools|Technologies|Concepts|Cloud|Data|Databases|Platforms|Skills|Methodologies|Methods|Certifications|Interests|DevOps|Testing|Software|Hardware)";
const LIST_LABEL = `(?:(?:Programming|Technical|Soft|Other|Core|Developer)\\s+)?${LIST_WORD}(?:\\s*(?:,|and|&)\\s*${LIST_WORD})*`;
const STARTS_WITH_LABEL = new RegExp(`^\\s*(?:[•\\-*]\\s*)?${LIST_LABEL}:\\s`);
const LABEL_INSIDE = new RegExp(`\\s+(${LIST_LABEL}:\\s)`, "g");

// a pdf sometimes hands back two rows of a skills section as one line, like "Tools: Git, Docker Concepts: Testing, Agile".
// each labelled row goes back on its own line, so a skill added to one row does not land in the middle of the next
export function splitLabelledLists(text: string): string {
  return text
    .split("\n")
    .map((line) => {
      // only a line that is itself a labelled row is looked at, and only past its own label
      const own = line.match(STARTS_WITH_LABEL)?.[0];
      return own ? own + line.slice(own.length).replace(LABEL_INSIDE, "\n$1") : line;
    })
    .join("\n");
}

// the text of a file, ready to score. a file can carry a character the database refuses to store,
// a pdf can run two rows of the skills section together, and an absurdly long file is cut to the length a pasted resume can be
export function tidyFileText(text: string): string {
  return splitLabelledLists(withoutNulls(text)).slice(0, MAX_RESUME_CHARS);
}
