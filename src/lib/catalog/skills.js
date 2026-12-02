/**
 * Skill vocabulary with synonyms (plan §11.3: "postgres" = "postgresql"). Matching is on
 * word boundaries that also work for names like C++, C#, .NET and Node.js. Pure, no imports.
 */

/** canonical → synonyms (all lowercase). */
export const SKILL_SYNONYMS = Object.freeze({
  postgresql: ["postgres", "psql"],
  javascript: ["js", "ecmascript"],
  typescript: ["ts"],
  "node.js": ["node", "nodejs"],
  "next.js": ["nextjs"],
  react: ["react.js", "reactjs"],
  kubernetes: ["k8s"],
  aws: ["amazon web services"],
  gcp: ["google cloud", "google cloud platform"],
  azure: ["microsoft azure"],
  go: ["golang"],
  "c#": ["csharp", "c sharp"],
  "c++": ["cpp"],
  ".net": ["dotnet", "asp.net"],
  "machine learning": ["ml"],
  llm: ["llms", "large language model", "large language models"],
  "ci/cd": ["cicd", "continuous integration"],
  "power bi": ["powerbi"],
  sql: ["t-sql", "pl/sql"],
  "a/b testing": ["ab testing", "experimentation"],
});

function escape(s) {
  return s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
}

const cache = new Map();

/**
 * A matcher for one profile skill, including its catalog synonyms.
 * @param {string} skill as the user typed it
 * @returns {RegExp}
 */
export function skillPattern(skill) {
  const key = String(skill ?? "").trim().toLowerCase();
  if (cache.has(key)) return cache.get(key);
  let terms = [key];
  for (const [canonical, syns] of Object.entries(SKILL_SYNONYMS)) {
    if (canonical === key || syns.includes(key)) terms = [canonical, ...syns];
  }
  // Very short synonyms ("go", "r", "ts", "js") only match as written in uppercase-insensitive
  // whole words; the boundaries below exclude letters, digits, "+", "#" and ".x" continuations.
  const body = terms.filter(Boolean).map(escape).join("|");
  const re = new RegExp(`(?<![A-Za-z0-9+#.])(?:${body})(?![A-Za-z0-9+#]|\\.[A-Za-z0-9])`, "i");
  if (cache.size > 5000) cache.clear();
  cache.set(key, re);
  return re;
}
