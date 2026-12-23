import { scanResume, type DegreeLevel, type JdHints, type LayoutMeta, type ScanResult } from "@resumefit/scoring";
import { HARD_SKILLS, SOFT_SKILLS } from "@resumefit/skills-data";

// nothing in here touches the database or a file, so the server and the browser score with this very same code

// a skill someone added by hand
export type CustomSkill = { name: string; category: "hard" | "soft" };

// the parts of a scan that decide its result
export type ScanInputs = {
  resumeText: string;
  jdText: string;
  jobTitle?: string | null;
  jobUrl?: string | null;
  educationOverride?: string | null;
  customSkills?: CustomSkill[];
  layout?: LayoutMeta | null;
  // when the scan was first made, so "Present" always means the same month
  today?: Date;
  // extra facts about the posting from the optional smarter read
  hints?: JdHints | null;
};

// runs the scoring engine with the full skill lists plus the user's own skills
export function runScan(inputs: ScanInputs, dictionary: CustomSkill[] = []): ScanResult {
  const own = (category: "hard" | "soft") => dictionary.filter((skill) => skill.category === category).map((skill) => ({ name: skill.name }));
  const known = new Set([...HARD_SKILLS, ...SOFT_SKILLS].map((skill) => skill.name.toLowerCase()));
  const fresh = (skills: { name: string }[]) => skills.filter((skill) => !known.has(skill.name.toLowerCase()));
  return scanResume({
    resumeText: inputs.resumeText,
    jdText: inputs.jdText,
    jobTitle: inputs.jobTitle ?? undefined,
    jobUrl: inputs.jobUrl ?? undefined,
    educationOverride: (inputs.educationOverride as DegreeLevel | "none" | null | undefined) ?? null,
    customSkills: inputs.customSkills,
    layout: inputs.layout,
    today: inputs.today,
    hints: inputs.hints,
    hardSkills: [...HARD_SKILLS, ...fresh(own("hard"))],
    softSkills: [...SOFT_SKILLS, ...fresh(own("soft"))],
  });
}
