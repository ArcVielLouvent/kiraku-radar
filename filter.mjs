// Decides whether a post is a PERSON WITH A NEED (not a product page, launch, or job post).
export const topicRe = /prompt|snippet|bookmark|claude\.md|cursor ?rules|custom instructions|system prompt|slash command/i;
export const needRe = /\b(i keep|i always|i constantly|i lose|i lost|i forget|i forgot|i can'?t find|how do (you|i)|where do (you|i)|what do you use|anyone else|does anyone|is there (a|an|any)|any (tool|app|way)|looking for|recommend|suggestions?|struggl\w*|annoying|frustrat\w*|tired of|sick of|pain)\b/i;
export const mgmtRe = /\b(save|saving|saved|store|storing|organi[sz]e\w*|manage|managing|reuse|re-use|library|lose|losing|lost|rewrit\w*|copy.?past\w*|track|sync\w*|share|sharing|across (projects|tools|chats)|bookmark\w*)\b/i;
export const launchRe = /^(show|launch) hn|\b(we|i)('ve| have)? (just )?(built|made|created|launched|released)|introducing|check out my|my new (app|tool|project)|announcing/i;
export const hiringRe = /who is hiring|who wants to be hired|seeking freelancer|freelancer\?|\bhiring\b/i;

export function classify(f) {
  const head = f.title + ' ' + (f.text || '').slice(0, 200);
  if (hiringRe.test(f.title + ' ' + (f.parent || ''))) return null;
  if (launchRe.test(head)) return null;
  const hay = f.title + ' ' + (f.text || '');
  if (!topicRe.test(hay)) return null;
  if (f.trusted) return 'request';
  if (!needRe.test(hay)) return null;
  if (!mgmtRe.test(hay)) return null;
  return 'need';
}
