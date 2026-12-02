/**
 * Role-family catalog (plan §11.2): one structure with each family's key, label, title
 * patterns, skill vocabulary, adjacent families and default interview question kinds. Used to
 * derive `JobPosting.roleFamily` and a profile's families, and later by Prep, Practice and
 * Market Pulse. Pure, no imports.
 *
 * `ORDER` is the detection order: specific families before the generic ones, so
 * "Engineering Manager" is management and "Frontend Engineer" is frontend, not software.
 */

const f = (key, label, patterns, skills, adjacent, questionKinds) =>
  Object.freeze({ key, label, patterns: Object.freeze(patterns), skills: Object.freeze(skills), adjacent: Object.freeze(adjacent), questionKinds: Object.freeze(questionKinds) });

/** @type {Readonly<Record<string, {key:string, label:string, patterns:readonly RegExp[], skills:readonly string[], adjacent:readonly string[], questionKinds:readonly string[]}>>} */
export const ROLE_FAMILIES = Object.freeze({
  engineering_management: f("engineering_management", "Engineering management",
    [/\b(engineering|software|development|technical|data|platform|infrastructure)\s+(manager|director|lead\s+manager)\b/, /\b(head|vp|vice president|director)\s+of\s+(engineering|software|data|platform|infrastructure)\b/, /\bcto\b/],
    ["leadership", "hiring", "roadmap", "agile", "people management"], ["software_engineering", "product_management", "backend"], ["BEHAVIORAL", "SYSTEM_DESIGN"]),
  product_management: f("product_management", "Product management",
    [/\bproduct\s+(manager|owner|lead|director)\b/, /\b(head|vp|director)\s+of\s+product\b/, /\btechnical\s+program\s+manager\b/, /\bprogram\s+manager\b/],
    ["roadmap", "analytics", "sql", "a/b testing", "agile"], ["engineering_management", "data_analytics"], ["BEHAVIORAL", "CASE"]),
  ml_ai_engineering: f("ml_ai_engineering", "ML / AI engineering",
    [/\b(machine learning|ml|ai|llm|deep learning|nlp|computer vision|genai|generative ai)\s+(engineer|developer|scientist|researcher|architect)\b/, /\bmlops\b/, /\bapplied scientist\b/, /\bresearch (engineer|scientist)\b/],
    ["python", "pytorch", "tensorflow", "llm", "machine learning", "kubernetes", "spark"], ["data_science", "data_engineering", "backend"], ["TECHNICAL", "SYSTEM_DESIGN", "CODING"]),
  data_science: f("data_science", "Data science",
    [/\bdata scientist\b/, /\bdata science\b/, /\bquantitative (analyst|researcher)\b/, /\bstatistician\b/],
    ["python", "r", "sql", "statistics", "machine learning", "pandas"], ["ml_ai_engineering", "data_analytics", "data_engineering"], ["TECHNICAL", "CASE", "CODING"]),
  data_engineering: f("data_engineering", "Data engineering",
    [/\bdata (engineer|architect|platform engineer)\b/, /\b(etl|analytics|big data) engineer\b/, /\bdata warehouse\b/],
    ["sql", "python", "spark", "airflow", "kafka", "snowflake", "dbt", "aws"], ["data_analytics", "backend", "data_science"], ["TECHNICAL", "SYSTEM_DESIGN", "CODING"]),
  data_analytics: f("data_analytics", "Data analytics",
    [/\b(data|business|bi|business intelligence|reporting|product|marketing|financial)\s+analyst\b/, /\banalytics (engineer|manager|lead)\b/, /\bdata analytics\b/],
    ["sql", "excel", "tableau", "power bi", "python", "statistics"], ["data_engineering", "data_science", "product_management"], ["TECHNICAL", "CASE", "BEHAVIORAL"]),
  devops_sre_platform: f("devops_sre_platform", "DevOps / SRE / platform",
    [/\b(devops|site reliability|sre|platform|infrastructure|cloud|systems|devsecops|reliability|build|release)\s+(engineer|developer|architect|administrator)\b/, /\bsre\b/, /\bsystems administrator\b/],
    ["kubernetes", "terraform", "aws", "gcp", "azure", "docker", "linux", "ci/cd"], ["backend", "security", "software_engineering"], ["TECHNICAL", "SYSTEM_DESIGN"]),
  security: f("security", "Security",
    [/\b(security|cybersecurity|cyber security|appsec|application security|information security|infosec|offensive security|product security)\s+(engineer|analyst|architect|specialist|researcher)\b/, /\bpenetration tester\b/, /\bsoc analyst\b/],
    ["security", "siem", "cloud security", "python", "networking"], ["devops_sre_platform", "backend"], ["TECHNICAL", "BEHAVIORAL"]),
  qa_test: f("qa_test", "QA / test",
    [/\b(qa|quality assurance|test|testing|automation test|sdet|quality)\s+(engineer|analyst|lead|developer)\b/, /\bsdet\b/, /\bsoftware (development )?engineer in test\b/],
    ["selenium", "playwright", "cypress", "python", "java", "test automation"], ["software_engineering", "backend", "frontend"], ["TECHNICAL", "CODING"]),
  mobile: f("mobile", "Mobile",
    [/\b(ios|android|mobile|react native|flutter)\s+(engineer|developer)\b/, /\b(engineer|developer),?\s+(ios|android|mobile)\b/],
    ["swift", "kotlin", "ios", "android", "react native", "flutter"], ["frontend", "software_engineering", "fullstack"], ["CODING", "SYSTEM_DESIGN"]),
  frontend: f("frontend", "Frontend",
    [/\b(front[ -]?end|ui|web|javascript|react|angular|vue)\s+(engineer|developer)\b/, /\b(engineer|developer),?\s+(front[ -]?end|web|ui)\b/],
    ["javascript", "typescript", "react", "css", "html", "next.js", "vue", "angular"], ["fullstack", "mobile", "software_engineering"], ["CODING", "TECHNICAL"]),
  backend: f("backend", "Backend",
    [/\b(back[ -]?end|server|api|java|python|golang|go|ruby|node(\.js)?|\.net|c#|scala|rust|distributed systems)\s+(engineer|developer)\b/, /\b(engineer|developer),?\s+(back[ -]?end|server|api)\b/],
    ["java", "python", "go", "sql", "postgresql", "kafka", "aws", "microservices", "kubernetes"], ["fullstack", "software_engineering", "data_engineering", "devops_sre_platform"], ["CODING", "SYSTEM_DESIGN"]),
  fullstack: f("fullstack", "Full-stack",
    [/\bfull[ -]?stack\b/],
    ["javascript", "typescript", "react", "node.js", "python", "sql", "aws"], ["frontend", "backend", "software_engineering"], ["CODING", "SYSTEM_DESIGN"]),
  solutions_architecture: f("solutions_architecture", "Solutions architecture",
    [/\b(solutions?|enterprise|technical|cloud)\s+architect\b/, /\bsolutions? engineer\b/, /\bsales engineer\b/, /\bcustomer engineer\b/, /\bforward deployed engineer\b/],
    ["aws", "azure", "gcp", "architecture", "presentations"], ["devops_sre_platform", "backend", "software_engineering"], ["TECHNICAL", "BEHAVIORAL", "SYSTEM_DESIGN"]),
  software_engineering: f("software_engineering", "Software engineering",
    [/\b(software|application|applications|systems software|embedded|firmware|computer)\s+(engineer|developer|programmer)\b/, /\b(swe|sde)\b/, /\b(developer|programmer)\b/, /\bsoftware development engineer\b/, /\bit specialist\s*\(appsw\)/, /\bengineer\b.*\bsoftware\b/],
    ["java", "python", "javascript", "typescript", "go", "c++", "sql", "aws", "git"], ["backend", "fullstack", "frontend", "mobile", "devops_sre_platform"], ["CODING", "SYSTEM_DESIGN", "BEHAVIORAL"]),
  other: f("other", "Other", [], [], [], ["BEHAVIORAL"]),
});

/** Detection order (first match wins). */
export const ORDER = Object.freeze([
  "engineering_management", "product_management", "ml_ai_engineering", "data_science", "data_engineering", "data_analytics",
  "devops_sre_platform", "security", "qa_test", "mobile", "frontend", "fullstack", "backend", "solutions_architecture", "software_engineering",
]);

/** @type {readonly string[]} */
export const ROLE_FAMILY_KEYS = Object.freeze(Object.keys(ROLE_FAMILIES));

/**
 * Role family of a job title, or "other".
 * @param {string|null|undefined} title
 * @returns {string} a ROLE_FAMILIES key
 */
export function deriveRoleFamily(title) {
  const t = String(title ?? "").toLowerCase().replace(/[–—]/g, "-");
  if (!t) return "other";
  for (const key of ORDER) if (ROLE_FAMILIES[key].patterns.some((re) => re.test(t))) return key;
  return "other";
}

/**
 * @param {string} a
 * @param {string} b
 * @returns {boolean} whether two families are adjacent (either direction)
 */
export function familiesAdjacent(a, b) {
  return Boolean(ROLE_FAMILIES[a]?.adjacent.includes(b) || ROLE_FAMILIES[b]?.adjacent.includes(a));
}
