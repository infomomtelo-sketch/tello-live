/** Website chat is not for clinical/medical businesses (no PHI, no BAA). Two or more clear clinical words in the business name or website stops setup. Care homes are welcome on tello.live for licensing/records; the gate message says so. */
const HEALTH_WORDS = /\b(patients?|clinic|clinics|medical|physicians?|dentists?|dental|pharmacy|hospital|therap(?:y|ist|ists)|mental health|nursing|home health|health ?care|medications?|urgent care|chiropract\w*|dermatolog\w*|pediatric\w*|surgeon|surgery|hipaa)\b/gi;
export function looksLikeHealthCare(...texts: string[]): boolean {
  const hits = new Set((texts.join(" ").match(HEALTH_WORDS) || []).map((w) => w.toLowerCase()));
  return hits.size >= 2;
}
export const HEALTH_MSG = "The website chat is not for clinical or medical businesses. Care homes are welcome on tello.live for California licensing and records questions — No PHI: staff and business information only, never resident names, medical details, medications, diagnoses, or care records. If this is a mistake, email support@tello.live.";
