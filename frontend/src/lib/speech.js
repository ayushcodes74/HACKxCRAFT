/**
 * Shared Web Speech API helpers for English, Hindi, and Hinglish voice input.
 *
 * Chrome/Edge's `hi-IN` recognizer accurately captures Hindi AND code-switched
 * Hinglish phrases (including English medical terms like "fever", "CT scan",
 * "BP tablet"), whereas `en-IN` frequently drops or garbles Hindi words.
 */

export const VOICE_LANG_OPTIONS = [
  { id: "hinglish", label: "Hinglish" },
  { id: "hi", label: "हिंदी" },
  { id: "en", label: "English" },
];

export const TRAILING_CONNECTOR_RE =
  /(?:\b(?:i|i\s+have|i\s+am|i'm|my|me|the|a|an|and|or|with|for|to|in|of|at|on|from|since|very|feeling|mujhe|mera|meri|mere|maine|hum|aur|ya|mein|me|se|ko|ka|ki|ke|hai|ho|raha|rahi|bahut)|(?:मुझे|मेरा|मेरी|मेरे|मैंने|हम|और|या|में|से|को|का|की|के|है|हो|रहा|रही|बहुत))\s*$/i;

export const INCOMPLETE_FRAGMENT_SET = new Set([
  "i",
  "i have",
  "i am",
  "im",
  "i'm",
  "my",
  "me",
  "the",
  "a",
  "an",
  "and",
  "or",
  "um",
  "uh",
  "hmm",
  "hm",
  "err",
  "mujhe",
  "mera",
  "meri",
  "mere",
  "maine",
  "मुझे",
  "मेरा",
  "मेरी",
  "मेरे",
  "मैंने",
]);

export function getSpeechLang(mode) {
  if (mode === "hi" || mode === "hinglish") return "hi-IN";
  return "en-IN";
}

export function normSpeech(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s]+/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function mergeTranscriptPair(prev, next) {
  const a = String(prev || "").trim();
  const b = String(next || "").trim();
  if (!a) return b;
  if (!b) return a;
  const na = normSpeech(a);
  const nb = normSpeech(b);
  if (!nb || na === nb) return a;
  if (nb.startsWith(na)) return b;
  if (na.startsWith(nb)) return a;
  const aWords = a.split(/\s+/);
  const bWords = b.split(/\s+/);
  const maxOverlap = Math.min(aWords.length, bWords.length);
  for (let k = maxOverlap; k >= 1; k -= 1) {
    const tail = normSpeech(aWords.slice(-k).join(" "));
    const head = normSpeech(bWords.slice(0, k).join(" "));
    if (tail && tail === head) {
      return [...aWords, ...bWords.slice(k)].join(" ");
    }
  }
  return `${a} ${b}`;
}

export function mergeSpeechResults(results) {
  let finalText = "";
  let interimText = "";
  for (let i = 0; i < results.length; i += 1) {
    const res = results[i];
    const chunk = String(res?.[0]?.transcript || "").trim();
    if (!chunk) continue;
    if (res.isFinal) {
      finalText = mergeTranscriptPair(finalText, chunk);
    } else {
      interimText = mergeTranscriptPair(interimText, chunk);
    }
  }
  return mergeTranscriptPair(finalText, interimText).trim();
}
