import type { SemanticSlot } from "../compiler/slots";
import type { FormNode } from "../graph/formGraph";
import type { AtsPlatform } from "./atsFrames";

function indexed(idOrName: string, prefix: string): number | undefined {
  const match = new RegExp(`^${prefix}--(\\d+)$`, "u").exec(idOrName);
  return match ? Number(match[1]) : undefined;
}

const RESUME = /r[eé]sum[eé]|\bcv\b|lebenslauf|curriculum vitae|^\W*curr[ií]culum\W*$|\bcurr[ií]culo\b|hoja de vida/iu;

export function isResumeUpload(text: string): boolean {
  return RESUME.test(text);
}

const JOB_FIELDS = {
  "company-name": "experience.company",
  title: "experience.title",
  "start-date-month": "experience.startMonth",
  "start-date-year": "experience.startYear",
  "end-date-month": "experience.endMonth",
  "end-date-year": "experience.endYear",
} as const;

function greenhouseSlot(node: FormNode): SemanticSlot | undefined {
  const id = node.rawId;
  const name = node.rawName;
  if (id === "first_name") return { kind: "identity.givenName" };
  if (id === "last_name") return { kind: "identity.familyName" };
  if (id === "preferred_name") return { kind: "identity.preferredName" };
  if (id === "email") return { kind: "identity.email" };
  if (id === "phone") return { kind: "identity.phone" };
  if (id === "country") return { kind: "identity.address", part: "country" };
  if (id === "candidate-location" || id === "auto_complete_input") {
    return { kind: "identity.address", part: "city" };
  }
  if (node.control === "file" && (/resume/iu.test(id) || /resume/iu.test(name) || isResumeUpload(node.label))) {
    return { kind: "resume" };
  }

  const schoolIdx = indexed(id, "school");
  if (schoolIdx !== undefined) return { kind: "education.school", index: schoolIdx };
  const degreeIdx = indexed(id, "degree");
  if (degreeIdx !== undefined) return { kind: "education.degree", index: degreeIdx };
  const disciplineIdx = indexed(id, "discipline");
  if (disciplineIdx !== undefined) return { kind: "education.major", index: disciplineIdx };
  const startMonthIdx = indexed(id, "start-month");
  if (startMonthIdx !== undefined) return { kind: "education.startMonth", index: startMonthIdx };
  const startYearIdx = indexed(id, "start-year");
  if (startYearIdx !== undefined) return { kind: "education.startYear", index: startYearIdx };
  const endMonthIdx = indexed(id, "end-month");
  if (endMonthIdx !== undefined) return { kind: "education.endMonth", index: endMonthIdx };
  const endYearIdx = indexed(id, "end-year");
  if (endYearIdx !== undefined) return { kind: "education.endYear", index: endYearIdx };

  // Job rows use one dash (end-date-year-0), education rows two (end-year--0).
  const job = /^(company-name|title|(?:start|end)-date-(?:month|year))--?(\d+)$/u.exec(id);
  if (job) return { kind: JOB_FIELDS[job[1] as keyof typeof JOB_FIELDS], index: Number(job[2]) };

  if (id === "gender" || name === "job_application[gender]") {
    return { kind: "demographic", topic: "gender", questionText: node.label || "Gender" };
  }
  if (id === "hispanic_ethnicity" || id === "race" || /race|ethnic|hispanic/iu.test(id)) {
    return { kind: "demographic", topic: "race", questionText: node.label || "Race / Ethnicity" };
  }
  if (id === "veteran_status" || /veteran/iu.test(id)) {
    return { kind: "demographic", topic: "veteran", questionText: node.label || "Veteran status" };
  }
  if (id === "disability_status" || /disability/iu.test(id)) {
    return { kind: "demographic", topic: "disability", questionText: node.label || "Disability status" };
  }
  return undefined;
}

function ashbySlot(node: FormNode): SemanticSlot | undefined {
  const id = node.rawId;
  if (id === "_systemfield_name") return { kind: "identity.fullName" };
  if (id === "_systemfield_email") return { kind: "identity.email" };
  if (id === "_systemfield_resume" || (node.control === "file" && isResumeUpload(node.label))) {
    return { kind: "resume" };
  }
  return undefined;
}

function leverSlot(node: FormNode): SemanticSlot | undefined {
  const name = node.rawName;
  const fullUrl = node.inputType === "url";
  if (name === "name") return { kind: "identity.fullName" };
  if (name === "email") return { kind: "identity.email" };
  if (name === "phone") return { kind: "identity.phone" };
  if (name === "org") return { kind: "experience.company", index: 0 };
  if (name === "location") return { kind: "identity.address", part: "city" };
  if (name === "resume" || (node.control === "file" && isResumeUpload(node.label))) {
    return { kind: "resume" };
  }
  const urlMatch = /^urls\[([^\]]+)\]$/iu.exec(name);
  if (urlMatch) {
    const label = urlMatch[1]!.toLowerCase();
    if (label.includes("linkedin")) return { kind: "link", types: ["linkedin"], fullUrl };
    if (label.includes("github")) return { kind: "link", types: ["github"], fullUrl };
    if (label.includes("twitter") || label === "x") return { kind: "link", types: ["x"], fullUrl };
    return { kind: "link", types: ["portfolio"], fullUrl };
  }
  if (name.startsWith("eeo[gender")) return { kind: "demographic", topic: "gender", questionText: node.label || "Gender" };
  if (name.startsWith("eeo[race")) return { kind: "demographic", topic: "race", questionText: node.label || "Race" };
  if (name.startsWith("eeo[veteran")) return { kind: "demographic", topic: "veteran", questionText: node.label || "Veteran" };
  if (name.startsWith("eeo[disability")) return { kind: "demographic", topic: "disability", questionText: node.label || "Disability" };
  return undefined;
}

// The heading decides: a hint may still mention the resume ("highlight experiences from your resume").
const COVER_LETTER = /^\W*(?:(?:cover(?:ing)?|motivation(?:al)?|application) ?letter|lettre de motivation|motivationsschreiben|anschreiben|carta de presentaci[oó]n)/iu;

function wantsOnlyCoverLetter(label: string): boolean {
  const heading = /^[^(.:?]*/u.exec(label)![0];
  return COVER_LETTER.test(heading) && !isResumeUpload(heading);
}

export function matchAtsSlot(node: FormNode, platform: AtsPlatform): SemanticSlot | undefined {
  if (node.control === "file" && wantsOnlyCoverLetter(node.label)) return { kind: "ignore" };
  if (platform === "greenhouse") return greenhouseSlot(node);
  if (platform === "ashby") return ashbySlot(node);
  if (platform === "lever") return leverSlot(node);
  if (node.control === "file" && [node.label, node.combinedText].some(isResumeUpload)) {
    return { kind: "resume" };
  }
  return undefined;
}
