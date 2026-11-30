// Common English letter pairs and triples (well-known general stats, ordered loosely).
export const COMMON_BIGRAMS = `th he in er an re on at en nd ti es or te of ed is it al ar
st to nt ng se ha as ou io le ve co me de hi ri ro ic ne ea ra ce li ch ll be ma si om ur`.split(/\s+/);

export const COMMON_TRIGRAMS = `the and ing ion tio ent ati for her ter hat tha ere ate his con
res ver all ons nce men ith ted ers pro thi wit are ess not ive was ect rea com eve`.split(/\s+/);

export function bigramsOf(word: string): string[] {
  const out: string[] = [];
  for (let i = 1; i < word.length; i++) out.push(word.slice(i - 1, i + 1));
  return out;
}

export function trigramsOf(word: string): string[] {
  const out: string[] = [];
  for (let i = 2; i < word.length; i++) out.push(word.slice(i - 2, i + 1));
  return out;
}

/** Space transitions: " t" = space → first letter (word start), "e " = last letter → space (word end). */
export function spaceGramsOf(word: string): string[] {
  return word ? [" " + word[0], word[word.length - 1] + " "] : [];
}

export type GramKind = "pair" | "triple" | "start" | "end";

export function kindOf(gram: string): GramKind {
  if (gram[0] === " ") return "start";
  if (gram[gram.length - 1] === " ") return "end";
  return gram.length === 2 ? "pair" : "triple";
}

/** Show a gram with a visible space. */
export const showGram = (g: string) => g.replace(/ /g, "␣");

export function ngramsOf(word: string): string[] {
  return [...bigramsOf(word), ...trigramsOf(word), ...spaceGramsOf(word)];
}
