// No PHI on tello.live (Eli, Dec 18 2026: "Must be No phi").
// Staff and business information only. Never resident names, medical
// details, medications, diagnoses, or care records. Care homes are
// welcome for California licensing and records PROCESS questions.
//
// Two layers, honest limits:
// 1. Prompt rule (NO_PHI_RULE) in every Tello brain.
// 2. Code gate below: apparent PHI is refused before the model sees it,
//    and scrubbed out of every capture path (leads, unanswered list,
//    hub signups, feedback, briefing source rows, device memory).
// A regex gate is a floor, not a guarantee: it catches person-specific
// health detail shapes, it cannot judge every sentence. The prompt rule
// and the plain No-PHI copy carry the rest. No BAA; do not send PHI here.

export const NO_PHI_RULE =
  "No PHI: staff and business information only. Never ask for, accept, repeat, or store resident names, medical details, medications, diagnoses, or care records. Care homes are welcome for California licensing and records process questions, with no resident details. If someone starts sharing health details about a person, stop them plainly, do not repeat the details back, and redirect to the process question without details.";

export const PHI_REFUSAL =
  "Please stop — No PHI here. Staff and business information only: never resident names, medical details, medications, diagnoses, or care records. I did not save that. Ask the process question without details, for example which form, which website, or what step comes next.";

const PERSON = /\b(resident|patient|client|my\s+(mother|father|mom|dad|husband|wife|grandmother|grandfather|grandma|grandpa|aunt|uncle|son|daughter)|one of (our|my) residents|our resident|the resident)\b/i;
const CONDITION = /\b(diagnos\w*|diabetes|diabetic|dementia|alzheimer\w*|parkinson\w*|stroke|seizure\w*|hospice|incontin\w*|wound|bed ?sore|pressure (ulcer|injury)|blood pressure|blood sugar|insulin|oxygen|catheter|feeding tube|dialysis|cancer|pneumonia|uti|urinary|fall(en)? (today|yesterday|last|this)|fell (today|yesterday|last|this)|hospitali[sz]\w*|er visit|emergency room)\b/i;
const MED = /\b(metformin|lisinopril|amlodipine|atorvastatin|levothyroxine|gabapentin|furosemide|warfarin|apixaban|donepezil|memantine|quetiapine|risperidone|sertraline|trazodone|hydrocodone|oxycodone|tramadol|morphine|lorazepam|alprazolam|zolpidem|omeprazole|pantoprazole|losartan|metoprolol|carvedilol|simvastatin|clopidogrel|aspirin|acetaminophen|ibuprofen|medication|medications|prescription|dosage|dose of)\b/i;
const DOSAGE = /\b\d+(\.\d+)?\s?(mg|mcg|ml|units?)\b/i;
const NAMED_RESIDENT = /\b(resident|patient)\s+[A-Z][a-z]+(\s+[A-Z][a-z]+)?\b/;
const SSN = /\b\d{3}-\d{2}-\d{4}\b/;

/** True when text looks like health detail about an identifiable person.
 *  General process questions ("how do I document medication passes on the
 *  MAR?") must pass: a person reference or a dosage shape is required. */
export function looksLikePhi(text: string): boolean {
  const t = String(text || "");
  if (!t) return false;
  if (SSN.test(t)) return true;
  if (NAMED_RESIDENT.test(t)) return true;
  if (DOSAGE.test(t) && (MED.test(t) || /\b(takes?|taking|give|given|administer\w*)\b/i.test(t))) return true;
  if (PERSON.test(t) && (CONDITION.test(t) || MED.test(t))) return true;
  if (/\bdiagnosed with\b/i.test(t) && CONDITION.test(t)) return true;
  return false;
}

/** Sentence-level scrub for capture paths: PHI sentences become a plain
 *  marker, the rest of the message survives. Whole-text PHI collapses. */
export function scrubPhiText(text: string): string {
  const t = String(text || "");
  if (!t) return t;
  const parts = t.split(/(?<=[.!?])\s+|\n+/);
  const kept = parts.map((s) => (looksLikePhi(s) ? "[removed — No PHI]" : s));
  return kept.join(" ").replace(/(\[removed — No PHI\]\s*)+/g, "[removed — No PHI] ").trim();
}
