/**
 * Skill Mall cards (owner request 2026-12-16, TEAM-BRIEF "SKILL MALL v1"). One card per Story Bank theme tag
 * (catalog/stories.js): a story belongs to a card when it has the card's tag, so the Story Bank stays the one
 * place stories live. Each card teaches how to talk about the theme in an interview: what it means, what
 * interviewers listen for, questions you may hear, phrases, words, grammar, and its picture. English only (owner, 2026-12-16).
 * Pure, no imports beyond the story catalog. Written by hand; keys are the tag keys and never change.
 */
import { STORY_PROMPTS, STORY_TAG_BY_KEY, STORY_TAGS } from "./stories.js";

const p = (en) => Object.freeze({ en });
const w = (en, meaning) => Object.freeze({ en, meaning });
const g = (tip, example) => Object.freeze({ tip, example });

// Shared grammar tips used by many cards.
const PAST = g("Tell the story in the past tense.", "I noticed the error rate was rising, so I checked the logs.");
const I_NOT_WE = g("Say \"I\" for what you did. Use \"we\" only for the team.", "We had a deadline. I split the work into three parts.");
const RESULT = g("End with the result, using \"As a result,\" or \"In the end,\".", "As a result, page load time dropped by half.");
const REFLECT = g("For what you learned, use \"Now I…\" or \"Next time, I would…\".", "Next time, I would ask for the requirements in writing.");
const BECAUSE = g("Give your reason with \"because\" or \"so that\".", "I added a cache so that the page would load faster.");
const CONTRAST = g("Show a change of direction with \"but\" or \"however\".", "The plan looked simple. However, the data was messy.");

/**
 * Card content by key. `art` picks the picture (src/components/mall/CardArt.js) and `tone` its color.
 * @type {Readonly<Record<string, object>>}
 */
const CONTENT = {
  going_beyond: {
    art: "stairs", tone: 1,
    means: "You did more than your job asked, because it was the right thing for the team or the users. Interviewers want to see that you care about the outcome, not just the task.",
    lookFor: ["What was expected, and what extra you chose to do", "Why it mattered enough to do it", "The effect of the extra work"],
    questions: ["Tell me about a time you went beyond what was needed.", "Tell me about extra work that nobody would have noticed.", "When did you raise the bar for your team?"],
    phrases: [p("It wasn't part of my task, but…"), p("I noticed a gap and decided to fill it."), p("I went the extra mile to…"), p("Nobody asked me to, but it saved the team time."), p("I wanted to leave it better than I found it.")],
    words: [w("proactive", "acting before someone asks"), w("go the extra mile", "do more than expected"), w("raise the bar", "set a higher standard"), w("follow through", "finish what you started"), w("above and beyond", "much more than required")],
    grammar: [PAST, BECAUSE],
  },
  ownership: {
    art: "flag", tone: 2,
    means: "You took responsibility for something from start to finish, including the boring and hard parts. Interviewers want to hear that you don't wait for others to fix problems.",
    lookFor: ["What you owned, and that it was really yours", "Hard moments where you could have handed it off", "How you made sure it was finished and stayed working"],
    questions: ["Tell me about something you owned from start to finish.", "Tell me about a problem that wasn't yours, but you fixed it anyway.", "Tell me about a time you took responsibility for a mistake."],
    phrases: [p("I took ownership of…"), p("I drove it from design to launch."), p("I made sure it didn't fall through the cracks."), p("I was accountable for the result."), p("Even after launch, I kept an eye on it.")],
    words: [w("ownership", "acting like it's yours to finish"), w("accountable", "responsible for the result"), w("end to end", "from the start to the finish"), w("drive", "push work forward"), w("fall through the cracks", "be forgotten by everyone")],
    grammar: [I_NOT_WE, PAST],
  },
  leadership: {
    art: "flag", tone: 3,
    means: "You guided people or a piece of work toward a goal: setting direction, making decisions and helping others do their best. You don't need a manager title to show leadership.",
    lookFor: ["The goal and how you set direction", "A decision you made, and why", "How you helped the people around you, and the result"],
    questions: ["Tell me about a time you led a project or a group of people.", "Tell me about a time you had to make a decision for the team.", "How do you get a team aligned on a goal?"],
    phrases: [p("I led a team of … to …"), p("I set a clear goal and broke it into milestones."), p("I made the call to…"), p("I made sure everyone knew who owned what."), p("I unblocked the team by…")],
    words: [w("align", "get everyone to agree on the goal"), w("milestone", "a key step on the way to the goal"), w("delegate", "give a task to someone else"), w("unblock", "remove what stops progress"), w("make the call", "make the final decision")],
    grammar: [I_NOT_WE, BECAUSE],
  },
  influence: {
    art: "bubbles", tone: 4,
    means: "You changed what people believed or did without having power over them: with data, a prototype, listening, or by finding what they cared about.",
    lookFor: ["Who you needed to convince, and why they disagreed", "How you built your case: data, a demo, small steps", "Whether they changed their mind, and what happened"],
    questions: ["Tell me about a time you convinced others without having authority over them.", "Tell me about a time you got buy-in for an idea.", "How do you persuade a senior person who disagrees with you?"],
    phrases: [p("I didn't have authority over them, so I…"), p("I backed my proposal with data."), p("I built a small prototype to show it worked."), p("I listened to their concerns first."), p("In the end, they agreed to try it.")],
    words: [w("buy-in", "people's agreement and support"), w("persuade", "make someone agree"), w("stakeholder", "a person affected by the work"), w("proposal", "a suggested plan"), w("concern", "a worry someone has")],
    grammar: [CONTRAST, RESULT],
  },
  conflict: {
    art: "bubbles", tone: 5,
    means: "You worked through a disagreement with someone in a calm and respectful way, and found a way forward. Interviewers want to see that you focus on the problem, not the person.",
    lookFor: ["What the disagreement was about (facts, not blame)", "How you listened and looked for common ground", "How it was resolved, and the relationship after"],
    questions: ["Tell me about a disagreement with a teammate and how you resolved it.", "Tell me about a time you worked with a difficult person.", "Tell me about a time someone pushed back on your idea."],
    phrases: [p("We had different views on…"), p("I tried to understand their point of view."), p("We focused on what was best for the users."), p("We found a middle ground."), p("After that, we worked well together.")],
    words: [w("disagreement", "a difference of opinion"), w("common ground", "things both sides agree on"), w("compromise", "each side gives a little"), w("push back", "argue against something"), w("resolve", "settle a problem")],
    grammar: [PAST, CONTRAST],
  },
  disagree_commit: {
    art: "bubbles", tone: 6,
    means: "You disagreed with a decision and said so clearly, but once it was made you fully supported it. It shows you can speak up and still be a good teammate.",
    lookFor: ["Your view and how you shared it", "Why you chose to commit", "How you supported the decision afterwards"],
    questions: ["Tell me about a decision you disagreed with but supported anyway.", "Tell me about a time your idea wasn't chosen.", "How do you handle being overruled?"],
    phrases: [p("I shared my concerns openly."), p("Once the decision was made, I committed to it."), p("I wanted the team to succeed either way."), p("I raised the risks, then helped reduce them."), p("Looking back, it was the right call.")],
    words: [w("disagree and commit", "disagree, then fully support"), w("overrule", "decide against someone's view"), w("raise a concern", "say what worries you"), w("trade-off", "giving up one thing for another"), w("in hindsight", "looking back later")],
    grammar: [CONTRAST, REFLECT],
  },
  failure_learning: {
    art: "sprout", tone: 1,
    means: "Something went wrong, partly because of you, and you learned from it. Interviewers want honesty, not perfection: own it, fix it, and show what you do differently now.",
    lookFor: ["A real mistake that you own", "What you did to fix it", "What you changed afterwards"],
    questions: ["Tell me about a mistake you made and what you learned.", "Tell me about a project that didn't go as planned.", "Tell me about a time you failed."],
    phrases: [p("I made a mistake when I…"), p("I owned it and told the team right away."), p("To fix it, I…"), p("The lesson I learned was…"), p("Since then, I always…")],
    words: [w("setback", "a problem that slows you down"), w("root cause", "the real reason it happened"), w("lesson learned", "what you will do differently"), w("own up to", "admit a mistake"), w("prevent", "stop it happening again")],
    grammar: [REFLECT, PAST],
  },
  ambiguity: {
    art: "compass", tone: 2,
    means: "You made progress when the goal, the requirements or the path were unclear. Interviewers want to see how you ask questions, make assumptions and still move forward.",
    lookFor: ["What was unclear", "How you got clarity: questions, small experiments, assumptions", "How you moved forward and adjusted"],
    questions: ["Tell me about a time the goal or requirements were unclear.", "Tell me about a time you had to decide without all the information.", "How do you start a project with vague requirements?"],
    phrases: [p("The requirements were unclear at first."), p("I listed my assumptions and checked them."), p("I started with a small version to learn fast."), p("I asked the right people to clarify."), p("As we learned more, I adjusted the plan.")],
    words: [w("ambiguous", "not clear, can mean more than one thing"), w("assumption", "something you believe without proof"), w("clarify", "make clear"), w("iterate", "improve step by step"), w("scope", "what is included in the work")],
    grammar: [g("Use \"Since … , I …\" to explain a decision.", "Since nobody owned the decision, I wrote a short proposal."), RESULT],
  },
  prioritization: {
    art: "stack", tone: 3,
    means: "You chose what to do first and what not to do, when there was more work than time. Interviewers want your reasons: impact, urgency, cost, and who you talked to.",
    lookFor: ["The competing tasks", "How you decided: impact, urgency, effort", "What you said no to, and how you told people"],
    questions: ["Tell me about a time you had too much to do. How did you choose?", "Tell me about a time you said no to a request.", "How do you decide what to work on first?"],
    phrases: [p("I had more work than time, so I…"), p("I ranked the tasks by impact and effort."), p("I pushed back on a lower-priority request."), p("I agreed on the priorities with my manager."), p("We shipped the most important part first.")],
    words: [w("prioritize", "decide what comes first"), w("impact", "how much difference it makes"), w("urgent", "needed very soon"), w("trade-off", "giving up one thing for another"), w("defer", "do it later")],
    grammar: [BECAUSE, I_NOT_WE],
  },
  deadline_pressure: {
    art: "clock", tone: 4,
    means: "You delivered something important under a tight deadline without losing quality where it mattered. Interviewers listen for planning, focus and clear communication.",
    lookFor: ["The deadline and why it was tight", "How you planned, cut scope or got help", "What you delivered, and on time or not"],
    questions: ["Tell me about a time you delivered under a tight deadline.", "Tell me about a time you had to cut scope to ship.", "How do you work under pressure?"],
    phrases: [p("We had only … to deliver…"), p("I cut the scope to what mattered most."), p("I kept everyone updated on the risks."), p("We shipped on time."), p("After the launch, we cleaned up the shortcuts.")],
    words: [w("tight deadline", "very little time"), w("cut scope", "do less to finish on time"), w("ship", "release to users"), w("on track", "going as planned"), w("bottleneck", "the slowest point")],
    grammar: [PAST, RESULT],
  },
  teamwork: {
    art: "puzzle", tone: 5,
    means: "You worked well with others toward a shared goal, inside your team or across teams. Interviewers want your part in the team's success, and how you helped others.",
    lookFor: ["The shared goal and the team", "Your specific part", "How you communicated and helped others"],
    questions: ["Tell me about a team success you're proud of, and your part in it.", "Tell me about working with another team to get something done.", "How do you help a new teammate?"],
    phrases: [p("My part was to…"), p("I worked closely with the … team."), p("I kept everyone in the loop."), p("We split the work based on our strengths."), p("Together, we delivered…")],
    words: [w("collaborate", "work together"), w("cross-functional", "with people from different roles"), w("keep in the loop", "keep someone informed"), w("hand off", "pass work to someone"), w("support", "help someone")],
    grammar: [I_NOT_WE, PAST],
  },
  mentoring: {
    art: "sprout", tone: 6,
    means: "You helped someone grow: a junior engineer, a new hire or a peer. Interviewers want to see patience, good teaching and the person's progress.",
    lookFor: ["Who you helped and what they needed", "How you taught or guided, not just did it for them", "How they grew"],
    questions: ["Tell me about a time you helped a colleague grow.", "How do you onboard a new engineer?", "Tell me about someone you mentored."],
    phrases: [p("I paired with them on…"), p("I let them lead, and I reviewed."), p("I gave feedback in small steps."), p("Within a few months, they could…"), p("It was rewarding to see them grow.")],
    words: [w("mentor", "guide someone with less experience"), w("onboard", "help a new person start"), w("pair", "work together at one computer"), w("coach", "help someone improve"), w("grow", "become more skilled")],
    grammar: [PAST, RESULT],
  },
  customer_focus: {
    art: "heart", tone: 1,
    means: "You put the customer or user first: you listened to them, changed a plan because of them, or fixed something that hurt them. Interviewers want to see that users are real to you.",
    lookFor: ["Who the user was and what they needed", "How you learned about the need", "What you changed, and how users were helped"],
    questions: ["Tell me about a time you changed your plan because of a customer or user.", "Tell me about a time you used customer feedback.", "How do you decide what users really need?"],
    phrases: [p("I talked to users to understand…"), p("The feedback showed that…"), p("I changed the design because users…"), p("It made the experience much smoother."), p("Support tickets went down after that.")],
    words: [w("user need", "what users really want"), w("pain point", "a problem users feel"), w("feedback", "what people tell you about your work"), w("experience", "how it feels to use something"), w("advocate", "speak up for someone")],
    grammar: [BECAUSE, RESULT],
  },
  initiative: {
    art: "stairs", tone: 2,
    means: "You started something useful that nobody asked for: a tool, a process or a fix. Interviewers want to see that you spot problems and act on them.",
    lookFor: ["The problem you noticed", "Why you decided to act", "What you built and who used it"],
    questions: ["Tell me about something you started that nobody asked you to do.", "Tell me about an improvement you suggested.", "When did you see a problem before others did?"],
    phrases: [p("I noticed that we kept…"), p("I took the initiative to…"), p("I built a small tool to…"), p("I shared it, and other teams started using it."), p("It became part of our process.")],
    words: [w("initiative", "starting things on your own"), w("spot", "notice"), w("pitch", "present an idea"), w("adopt", "start using"), w("pilot", "a small first try")],
    grammar: [PAST, RESULT],
  },
  impact_metrics: {
    art: "chart", tone: 3,
    means: "Your work moved a number: revenue, cost, time, errors or users. Interviewers love numbers because they make your impact clear. Use only numbers you really know.",
    lookFor: ["The number before and after", "Your part in moving it", "How it was measured"],
    questions: ["Tell me about work that moved a number: revenue, cost, time or errors.", "What's the biggest impact you've had?", "How do you measure success?"],
    phrases: [p("It reduced … from … to …"), p("That saved about … per month."), p("We measured it with…"), p("It improved … by … percent."), p("The impact was…")],
    words: [w("metric", "a number you track"), w("baseline", "the number before the change"), w("reduce", "make smaller"), w("increase", "make bigger"), w("roughly", "about, not exact")],
    grammar: [g("Compare with \"from … to …\" and \"by …\".", "Latency went from 4 seconds to 1 second, a drop of 75 percent."), RESULT],
  },
  feedback: {
    art: "bubbles", tone: 4,
    means: "You gave or received hard feedback and handled it well. Interviewers want to see that you can hear criticism without getting defensive, and give it kindly and clearly.",
    lookFor: ["What the feedback was", "How you reacted or how you delivered it", "What changed afterwards"],
    questions: ["Tell me about a time you received hard feedback. What did you do?", "Tell me about a time you gave someone difficult feedback.", "How do you like to receive feedback?"],
    phrases: [p("At first it was hard to hear, but…"), p("I asked for specific examples."), p("I made a plan to improve…"), p("I gave the feedback privately and kindly."), p("I focused on the work, not the person.")],
    words: [w("constructive", "helpful, meant to improve"), w("defensive", "protecting yourself from criticism"), w("specific", "clear and exact"), w("improve", "get better"), w("follow up", "check again later")],
    grammar: [CONTRAST, REFLECT],
  },
  technical_deep_dive: {
    art: "gear", tone: 5,
    means: "A piece of technical work you can explain in detail: the problem, the design, the hard parts and the trade-offs. Interviewers check how deeply you understand your own work.",
    lookFor: ["The problem and why it was hard", "Your design and the alternatives", "Details: data flow, edge cases, what broke"],
    questions: ["Walk me through the technical work you're most proud of.", "What was the hardest technical problem you solved?", "Explain a system you built to a new teammate."],
    phrases: [p("The core problem was…"), p("At a high level, it works like this:"), p("The tricky part was…"), p("We considered …, but chose … because…"), p("If I built it again, I would…")],
    words: [w("architecture", "how the parts of a system fit together"), w("edge case", "an unusual input or situation"), w("trade-off", "giving up one thing for another"), w("bottleneck", "the slowest part"), w("under the hood", "how it works inside")],
    grammar: [g("Explain how something works in the present tense.", "The service reads from the queue and writes to the database."), BECAUSE],
  },
  system_design: {
    art: "boxes", tone: 6,
    means: "You designed a system and made trade-offs: what you optimized for, what you gave up, and why. Interviewers want clear reasons, not just a list of technologies.",
    lookFor: ["Requirements and constraints", "The main components and how data flows", "The trade-offs and why you chose them"],
    questions: ["Tell me about a system you designed and a trade-off you made.", "How did you design for scale or failure?", "What would you change in that design today?"],
    phrases: [p("The main requirements were…"), p("I split it into three services:"), p("We chose … over … because…"), p("The trade-off was…"), p("To handle failures, we…")],
    words: [w("component", "one part of a system"), w("latency", "how long a request takes"), w("throughput", "how much work per second"), w("consistency", "all parts see the same data"), w("scalable", "works when load grows")],
    grammar: [g("Use \"we chose X over Y because…\" for each decision.", "We chose Postgres over MongoDB because we needed transactions."), BECAUSE],
  },
  debugging: {
    art: "bug", tone: 1,
    means: "You found and fixed a hard problem: a bug, an outage or a strange behavior. Interviewers want your method: how you narrowed it down, not just the final fix.",
    lookFor: ["The symptom and its impact", "How you narrowed it down step by step", "The root cause, the fix and how you prevented it next time"],
    questions: ["Describe the hardest bug you've fixed.", "Tell me about a production incident you helped resolve.", "How do you debug a problem you can't reproduce?"],
    phrases: [p("Users started seeing…"), p("I reproduced it by…"), p("I narrowed it down to…"), p("The root cause turned out to be…"), p("To prevent it, I added…")],
    words: [w("reproduce", "make the bug happen again"), w("root cause", "the real reason"), w("narrow down", "make the search smaller"), w("incident", "a production problem"), w("postmortem", "a review after an incident")],
    grammar: [PAST, g("Show the order with \"First, … Then, … Finally, …\".", "First, I checked the logs. Then, I compared the two servers. Finally, I found the bad config.")],
  },
  performance: {
    art: "bolt", tone: 2,
    means: "You made something faster or cheaper. Interviewers want how you measured it, found the slow part and proved the change worked.",
    lookFor: ["What was slow and how you measured it", "How you found the bottleneck", "The before and after numbers"],
    questions: ["Tell me about a time you made something much faster.", "Tell me about a time you reduced cost.", "How do you find a performance problem?"],
    phrases: [p("I profiled it and found that…"), p("Most of the time was spent in…"), p("I added an index on…"), p("It went from … to …"), p("I set up a dashboard to track it.")],
    words: [w("profile", "measure where time is spent"), w("latency", "how long a request takes"), w("cache", "keep data close for fast reuse"), w("optimize", "make work better or faster"), w("p99", "the slowest 1 percent of requests")],
    grammar: [g("Compare with \"from … to …\".", "Response time went from 800 milliseconds to 120."), RESULT],
  },
  scaling: {
    art: "boxes", tone: 3,
    means: "You helped a system handle much more traffic or data. Interviewers want where it would have broken, what you changed, and how you tested it.",
    lookFor: ["How much growth, and where it would break", "What you changed: caching, sharding, queues", "How you tested and rolled it out"],
    questions: ["Tell me about a system that had to handle much more traffic or data.", "How did you prepare for a traffic spike?", "What broke first when load grew?"],
    phrases: [p("Traffic was growing fast, and…"), p("The database became the bottleneck."), p("We moved the heavy work to a queue."), p("We load-tested it before the launch."), p("It handled the peak without issues.")],
    words: [w("scale out", "add more machines"), w("shard", "split data across databases"), w("load test", "test with heavy traffic"), w("peak", "the busiest time"), w("capacity", "how much a system can handle")],
    grammar: [BECAUSE, RESULT],
  },
  reliability: {
    art: "shield", tone: 4,
    means: "You made a system fail less often or recover faster. Interviewers want what kept breaking, what you changed, and how you knew it worked.",
    lookFor: ["What kept failing and the impact", "What you changed: alerts, retries, tests, runbooks", "How reliability improved"],
    questions: ["Tell me about a time you made a system more reliable.", "How do you reduce on-call pain?", "Tell me about an outage and what changed after it."],
    phrases: [p("We kept getting paged for…"), p("I added alerts that catch it early."), p("I wrote a runbook so anyone could fix it."), p("I added retries with backoff."), p("Incidents went down after that.")],
    words: [w("uptime", "time the system works"), w("on-call", "being ready to fix problems"), w("runbook", "steps to fix a known problem"), w("retry", "try again after a failure"), w("graceful degradation", "still partly working when something fails")],
    grammar: [PAST, RESULT],
  },
  migration: {
    art: "boxes", tone: 5,
    means: "You moved a system or data from old to new without breaking things for users. Interviewers want the plan, the risks and how you kept it safe.",
    lookFor: ["Why the migration was needed", "The plan: steps, rollback, testing", "How it went, and what you would change"],
    questions: ["Tell me about a migration you planned or carried out.", "How did you move data without downtime?", "How did you reduce the risk of a big change?"],
    phrases: [p("We needed to move from … to …"), p("I planned it in small, safe steps."), p("We ran both systems side by side."), p("We had a rollback plan."), p("We finished with zero downtime.")],
    words: [w("migrate", "move to a new system"), w("rollback", "go back to the old version"), w("downtime", "time the system is not available"), w("backfill", "fill in old data"), w("cut over", "switch to the new system")],
    grammar: [g("Show the order with \"First, … Then, … Finally, …\".", "First, we copied the data. Then, we sent 10 percent of traffic. Finally, we switched everyone."), PAST],
  },
  security: {
    art: "shield", tone: 6,
    means: "You found or fixed a security risk, or made security easier for others. Interviewers want how you judged the risk and fixed it without blaming anyone.",
    lookFor: ["The risk and who could be affected", "How you fixed it quickly and safely", "What you changed so it doesn't come back"],
    questions: ["Tell me about a security problem you found or fixed.", "How do you balance security and speed?", "Tell me about a time you protected user data."],
    phrases: [p("I noticed that … was exposed."), p("I reported it and fixed it the same day."), p("I rotated the keys right away."), p("I added a check so it can't happen again."), p("No user data was affected.")],
    words: [w("vulnerability", "a weakness attackers can use"), w("exposed", "visible to people who shouldn't see it"), w("rotate keys", "replace secrets with new ones"), w("least privilege", "give only the access needed"), w("audit", "a careful check")],
    grammar: [PAST, BECAUSE],
  },
  data_quality: {
    art: "drops", tone: 1,
    means: "You made data more correct or trustworthy: you found bad data, fixed it and stopped it coming back. Interviewers want how you noticed and how you proved it was fixed.",
    lookFor: ["How you found the bad data", "The impact on users or decisions", "The fix and the checks you added"],
    questions: ["Tell me about a time you found and fixed bad data.", "How do you make sure data is correct?", "Tell me about a time a report was wrong."],
    phrases: [p("The numbers didn't add up."), p("I traced it back to…"), p("I cleaned up the bad records."), p("I added validation so it can't happen again."), p("Now the team trusts the data.")],
    words: [w("validation", "checking that data is correct"), w("duplicate", "a copy that shouldn't exist"), w("trace", "follow back to the start"), w("pipeline", "steps that move data"), w("accurate", "correct")],
    grammar: [PAST, RESULT],
  },
  automation: {
    art: "gear", tone: 2,
    means: "You automated manual work so people could do something more useful. Interviewers want how much time it saved and how you made it reliable.",
    lookFor: ["The manual work and its cost", "What you automated and how", "Time saved, errors avoided"],
    questions: ["Tell me about manual work you automated.", "Tell me about a tool you built for your team.", "How do you decide what to automate?"],
    phrases: [p("We spent hours every week on…"), p("I wrote a script that…"), p("It runs automatically every night."), p("It saved the team about … a week."), p("It also removed human errors.")],
    words: [w("automate", "make it run without a person"), w("manual", "done by hand"), w("script", "a small program for a task"), w("schedule", "run at set times"), w("error-prone", "easy to make mistakes")],
    grammar: [g("Use the present tense for what the tool does now.", "The script checks every server and sends a report."), RESULT],
  },
  code_quality: {
    art: "brackets", tone: 3,
    means: "You made code easier to read, change or test. Interviewers want why it mattered for the team, not just that the code looked nicer.",
    lookFor: ["What made the code hard to work with", "What you changed: tests, refactor, standards", "How it helped the team move faster"],
    questions: ["Tell me about a time you made code easier to change or test.", "How do you handle tech debt?", "Tell me about a refactor you led."],
    phrases: [p("The code was hard to change because…"), p("I refactored it step by step."), p("I added tests before changing it."), p("New features became faster to build."), p("Bugs in that area went down.")],
    words: [w("refactor", "improve code without changing behavior"), w("tech debt", "shortcuts that slow you down later"), w("readable", "easy to understand"), w("test coverage", "how much code tests check"), w("maintainable", "easy to keep working")],
    grammar: [BECAUSE, RESULT],
  },
};

/**
 * Every card, in the Story Bank tag order: `{key, kind, label, hint, means, lookFor, questions, phrases, words,
 * grammar, art, tone}`. `questions` starts with the Story Bank prompts for the tag.
 * @type {ReadonlyArray<object>}
 */
export const SKILL_CARDS = Object.freeze(
  STORY_TAGS.map((t) => {
    const c = CONTENT[t.key];
    const prompts = STORY_PROMPTS.filter((pr) => pr.tag === t.key).map((pr) => pr.text);
    const questions = [...new Set([...prompts, ...c.questions])].slice(0, 4);
    return Object.freeze({ key: t.key, kind: t.group, label: t.label, hint: t.hint, ...c, questions: Object.freeze(questions) });
  })
);

/** @type {Readonly<Record<string, object>>} */
export const SKILL_CARD_BY_KEY = Object.freeze(Object.fromEntries(SKILL_CARDS.map((c) => [c.key, c])));

/** @param {unknown} key @returns {boolean} */
export function isSkillCard(key) {
  return typeof key === "string" && Object.hasOwn(SKILL_CARD_BY_KEY, key) && Boolean(STORY_TAG_BY_KEY[key]);
}

/** Cards in "My cart" at once. */
export const SKILL_CART_MAX = 8;

/**
 * How far a card is collected, from the user's stories with its tag (no AI, no fake signals):
 * 0 none · 1 "Started" (a story) · 2 "Polished" (a final version or STAR) · 3 "Interview ready" (status READY).
 * @param {Array<{status:string, finalText?:string|null, situation?:string|null, action?:string|null, result?:string|null}>} stories
 * @returns {0|1|2|3}
 */
export function cardLevel(stories) {
  if (!stories?.length) return 0;
  if (stories.some((s) => s.status === "READY")) return 3;
  if (stories.some((s) => s.finalText || s.situation || s.action || s.result)) return 2;
  return 1;
}

/** @type {Readonly<Record<number, string>>} */
export const CARD_LEVEL_LABEL = Object.freeze({ 0: "Not started", 1: "Started", 2: "Polished", 3: "Interview ready" });
