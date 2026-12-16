/**
 * Skill Mall cards (owner request 2026-12-16, TEAM-BRIEF "SKILL MALL v1"). One card per Story Bank theme tag
 * (catalog/stories.js): a story belongs to a card when it has the card's tag, so the Story Bank stays the one
 * place stories live. Each card teaches how to talk about the theme in an interview: what it means, what
 * interviewers listen for, questions you may hear, phrases, words (with Mandarin), grammar, and its picture.
 * Pure, no imports beyond the story catalog. Written by hand; keys are the tag keys and never change.
 */
import { STORY_PROMPTS, STORY_TAG_BY_KEY, STORY_TAGS } from "./stories.js";

const p = (en, zh) => Object.freeze({ en, zh });
const w = (en, meaning, zh) => Object.freeze({ en, meaning, zh });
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
    phrases: [p("It wasn't part of my task, but…", "这不是我的任务，但是……"), p("I noticed a gap and decided to fill it.", "我发现了一个缺口，决定去补上。"), p("I went the extra mile to…", "我额外付出努力去……"), p("Nobody asked me to, but it saved the team time.", "没人要求我做，但它为团队节省了时间。"), p("I wanted to leave it better than I found it.", "我想让它比我接手时更好。")],
    words: [w("proactive", "acting before someone asks", "主动的"), w("go the extra mile", "do more than expected", "格外努力"), w("raise the bar", "set a higher standard", "提高标准"), w("follow through", "finish what you started", "坚持到底"), w("above and beyond", "much more than required", "超出要求")],
    grammar: [PAST, BECAUSE],
  },
  ownership: {
    art: "flag", tone: 2,
    means: "You took responsibility for something from start to finish, including the boring and hard parts. Interviewers want to hear that you don't wait for others to fix problems.",
    lookFor: ["What you owned, and that it was really yours", "Hard moments where you could have handed it off", "How you made sure it was finished and stayed working"],
    questions: ["Tell me about something you owned from start to finish.", "Tell me about a problem that wasn't yours, but you fixed it anyway.", "Tell me about a time you took responsibility for a mistake."],
    phrases: [p("I took ownership of…", "我负责了……／我主动承担了……"), p("I drove it from design to launch.", "我从设计一直推动到上线。"), p("I made sure it didn't fall through the cracks.", "我确保它不会被遗漏。"), p("I was accountable for the result.", "我对结果负责。"), p("Even after launch, I kept an eye on it.", "上线之后，我也一直在跟进。")],
    words: [w("ownership", "acting like it's yours to finish", "主人翁精神／负责到底"), w("accountable", "responsible for the result", "负有责任的"), w("end to end", "from the start to the finish", "端到端"), w("drive", "push work forward", "推动"), w("fall through the cracks", "be forgotten by everyone", "被遗漏")],
    grammar: [I_NOT_WE, PAST],
  },
  leadership: {
    art: "flag", tone: 3,
    means: "You guided people or a piece of work toward a goal: setting direction, making decisions and helping others do their best. You don't need a manager title to show leadership.",
    lookFor: ["The goal and how you set direction", "A decision you made, and why", "How you helped the people around you, and the result"],
    questions: ["Tell me about a time you led a project or a group of people.", "Tell me about a time you had to make a decision for the team.", "How do you get a team aligned on a goal?"],
    phrases: [p("I led a team of … to …", "我带领了……人的团队去……"), p("I set a clear goal and broke it into milestones.", "我设定了明确目标，并拆分成里程碑。"), p("I made the call to…", "我做出了……的决定。"), p("I made sure everyone knew who owned what.", "我确保每个人都清楚自己负责什么。"), p("I unblocked the team by…", "我通过……为团队扫清了障碍。")],
    words: [w("align", "get everyone to agree on the goal", "对齐／达成一致"), w("milestone", "a key step on the way to the goal", "里程碑"), w("delegate", "give a task to someone else", "委派"), w("unblock", "remove what stops progress", "扫除障碍"), w("make the call", "make the final decision", "拍板／做决定")],
    grammar: [I_NOT_WE, BECAUSE],
  },
  influence: {
    art: "bubbles", tone: 4,
    means: "You changed what people believed or did without having power over them: with data, a prototype, listening, or by finding what they cared about.",
    lookFor: ["Who you needed to convince, and why they disagreed", "How you built your case: data, a demo, small steps", "Whether they changed their mind, and what happened"],
    questions: ["Tell me about a time you convinced others without having authority over them.", "Tell me about a time you got buy-in for an idea.", "How do you persuade a senior person who disagrees with you?"],
    phrases: [p("I didn't have authority over them, so I…", "我对他们没有管理权，所以我……"), p("I backed my proposal with data.", "我用数据支持我的提议。"), p("I built a small prototype to show it worked.", "我做了一个小原型来证明它可行。"), p("I listened to their concerns first.", "我先听取了他们的顾虑。"), p("In the end, they agreed to try it.", "最后，他们同意试一试。")],
    words: [w("buy-in", "people's agreement and support", "认同与支持"), w("persuade", "make someone agree", "说服"), w("stakeholder", "a person affected by the work", "利益相关方"), w("proposal", "a suggested plan", "提案"), w("concern", "a worry someone has", "顾虑")],
    grammar: [CONTRAST, RESULT],
  },
  conflict: {
    art: "bubbles", tone: 5,
    means: "You worked through a disagreement with someone in a calm and respectful way, and found a way forward. Interviewers want to see that you focus on the problem, not the person.",
    lookFor: ["What the disagreement was about (facts, not blame)", "How you listened and looked for common ground", "How it was resolved, and the relationship after"],
    questions: ["Tell me about a disagreement with a teammate and how you resolved it.", "Tell me about a time you worked with a difficult person.", "Tell me about a time someone pushed back on your idea."],
    phrases: [p("We had different views on…", "我们对……有不同看法。"), p("I tried to understand their point of view.", "我试着理解他们的观点。"), p("We focused on what was best for the users.", "我们专注于对用户最好的方案。"), p("We found a middle ground.", "我们找到了折中方案。"), p("After that, we worked well together.", "之后，我们合作得很好。")],
    words: [w("disagreement", "a difference of opinion", "分歧"), w("common ground", "things both sides agree on", "共同点"), w("compromise", "each side gives a little", "妥协／折中"), w("push back", "argue against something", "反对／提出异议"), w("resolve", "settle a problem", "解决")],
    grammar: [PAST, CONTRAST],
  },
  disagree_commit: {
    art: "bubbles", tone: 6,
    means: "You disagreed with a decision and said so clearly, but once it was made you fully supported it. It shows you can speak up and still be a good teammate.",
    lookFor: ["Your view and how you shared it", "Why you chose to commit", "How you supported the decision afterwards"],
    questions: ["Tell me about a decision you disagreed with but supported anyway.", "Tell me about a time your idea wasn't chosen.", "How do you handle being overruled?"],
    phrases: [p("I shared my concerns openly.", "我公开说出了我的顾虑。"), p("Once the decision was made, I committed to it.", "决定一旦做出，我就全力支持。"), p("I wanted the team to succeed either way.", "无论如何，我都希望团队成功。"), p("I raised the risks, then helped reduce them.", "我先指出风险，然后帮忙降低风险。"), p("Looking back, it was the right call.", "回头看，那是正确的决定。")],
    words: [w("disagree and commit", "disagree, then fully support", "保留意见但全力执行"), w("overrule", "decide against someone's view", "否决"), w("raise a concern", "say what worries you", "提出顾虑"), w("trade-off", "giving up one thing for another", "权衡"), w("in hindsight", "looking back later", "事后看来")],
    grammar: [CONTRAST, REFLECT],
  },
  failure_learning: {
    art: "sprout", tone: 1,
    means: "Something went wrong, partly because of you, and you learned from it. Interviewers want honesty, not perfection: own it, fix it, and show what you do differently now.",
    lookFor: ["A real mistake that you own", "What you did to fix it", "What you changed afterwards"],
    questions: ["Tell me about a mistake you made and what you learned.", "Tell me about a project that didn't go as planned.", "Tell me about a time you failed."],
    phrases: [p("I made a mistake when I…", "我在……时犯了一个错误。"), p("I owned it and told the team right away.", "我承认了错误，并立刻告诉了团队。"), p("To fix it, I…", "为了解决它，我……"), p("The lesson I learned was…", "我学到的教训是……"), p("Since then, I always…", "从那以后，我总是……")],
    words: [w("setback", "a problem that slows you down", "挫折"), w("root cause", "the real reason it happened", "根本原因"), w("lesson learned", "what you will do differently", "经验教训"), w("own up to", "admit a mistake", "承认（错误）"), w("prevent", "stop it happening again", "防止")],
    grammar: [REFLECT, PAST],
  },
  ambiguity: {
    art: "compass", tone: 2,
    means: "You made progress when the goal, the requirements or the path were unclear. Interviewers want to see how you ask questions, make assumptions and still move forward.",
    lookFor: ["What was unclear", "How you got clarity: questions, small experiments, assumptions", "How you moved forward and adjusted"],
    questions: ["Tell me about a time the goal or requirements were unclear.", "Tell me about a time you had to decide without all the information.", "How do you start a project with vague requirements?"],
    phrases: [p("The requirements were unclear at first.", "一开始需求并不明确。"), p("I listed my assumptions and checked them.", "我列出了我的假设并逐一验证。"), p("I started with a small version to learn fast.", "我先做了一个小版本，以便快速学习。"), p("I asked the right people to clarify.", "我请相关的人澄清了问题。"), p("As we learned more, I adjusted the plan.", "随着了解更多，我调整了计划。")],
    words: [w("ambiguous", "not clear, can mean more than one thing", "模糊的"), w("assumption", "something you believe without proof", "假设"), w("clarify", "make clear", "澄清"), w("iterate", "improve step by step", "迭代"), w("scope", "what is included in the work", "范围")],
    grammar: [g("Use \"Since … , I …\" to explain a decision.", "Since nobody owned the decision, I wrote a short proposal."), RESULT],
  },
  prioritization: {
    art: "stack", tone: 3,
    means: "You chose what to do first and what not to do, when there was more work than time. Interviewers want your reasons: impact, urgency, cost, and who you talked to.",
    lookFor: ["The competing tasks", "How you decided: impact, urgency, effort", "What you said no to, and how you told people"],
    questions: ["Tell me about a time you had too much to do. How did you choose?", "Tell me about a time you said no to a request.", "How do you decide what to work on first?"],
    phrases: [p("I had more work than time, so I…", "工作多于时间，所以我……"), p("I ranked the tasks by impact and effort.", "我按影响和工作量给任务排了序。"), p("I pushed back on a lower-priority request.", "我拒绝了一个优先级较低的需求。"), p("I agreed on the priorities with my manager.", "我和经理就优先级达成了一致。"), p("We shipped the most important part first.", "我们先交付了最重要的部分。")],
    words: [w("prioritize", "decide what comes first", "确定优先级"), w("impact", "how much difference it makes", "影响"), w("urgent", "needed very soon", "紧急的"), w("trade-off", "giving up one thing for another", "权衡"), w("defer", "do it later", "推迟")],
    grammar: [BECAUSE, I_NOT_WE],
  },
  deadline_pressure: {
    art: "clock", tone: 4,
    means: "You delivered something important under a tight deadline without losing quality where it mattered. Interviewers listen for planning, focus and clear communication.",
    lookFor: ["The deadline and why it was tight", "How you planned, cut scope or got help", "What you delivered, and on time or not"],
    questions: ["Tell me about a time you delivered under a tight deadline.", "Tell me about a time you had to cut scope to ship.", "How do you work under pressure?"],
    phrases: [p("We had only … to deliver…", "我们只有……时间来交付……"), p("I cut the scope to what mattered most.", "我把范围缩减到最重要的部分。"), p("I kept everyone updated on the risks.", "我持续向大家同步风险。"), p("We shipped on time.", "我们按时交付了。"), p("After the launch, we cleaned up the shortcuts.", "上线后，我们清理了临时方案。")],
    words: [w("tight deadline", "very little time", "紧迫的截止日期"), w("cut scope", "do less to finish on time", "缩减范围"), w("ship", "release to users", "发布／上线"), w("on track", "going as planned", "按计划进行"), w("bottleneck", "the slowest point", "瓶颈")],
    grammar: [PAST, RESULT],
  },
  teamwork: {
    art: "puzzle", tone: 5,
    means: "You worked well with others toward a shared goal, inside your team or across teams. Interviewers want your part in the team's success, and how you helped others.",
    lookFor: ["The shared goal and the team", "Your specific part", "How you communicated and helped others"],
    questions: ["Tell me about a team success you're proud of, and your part in it.", "Tell me about working with another team to get something done.", "How do you help a new teammate?"],
    phrases: [p("My part was to…", "我负责的部分是……"), p("I worked closely with the … team.", "我与……团队紧密合作。"), p("I kept everyone in the loop.", "我让每个人都了解最新进展。"), p("We split the work based on our strengths.", "我们根据各自的长处分工。"), p("Together, we delivered…", "我们一起交付了……")],
    words: [w("collaborate", "work together", "协作"), w("cross-functional", "with people from different roles", "跨职能的"), w("keep in the loop", "keep someone informed", "随时告知进展"), w("hand off", "pass work to someone", "交接"), w("support", "help someone", "支持")],
    grammar: [I_NOT_WE, PAST],
  },
  mentoring: {
    art: "sprout", tone: 6,
    means: "You helped someone grow: a junior engineer, a new hire or a peer. Interviewers want to see patience, good teaching and the person's progress.",
    lookFor: ["Who you helped and what they needed", "How you taught or guided, not just did it for them", "How they grew"],
    questions: ["Tell me about a time you helped a colleague grow.", "How do you onboard a new engineer?", "Tell me about someone you mentored."],
    phrases: [p("I paired with them on…", "我和他们结对完成了……"), p("I let them lead, and I reviewed.", "我让他们主导，我来审核。"), p("I gave feedback in small steps.", "我分小步给出反馈。"), p("Within a few months, they could…", "几个月内，他们就能……"), p("It was rewarding to see them grow.", "看到他们成长很有成就感。")],
    words: [w("mentor", "guide someone with less experience", "指导／导师"), w("onboard", "help a new person start", "入职引导"), w("pair", "work together at one computer", "结对"), w("coach", "help someone improve", "辅导"), w("grow", "become more skilled", "成长")],
    grammar: [PAST, RESULT],
  },
  customer_focus: {
    art: "heart", tone: 1,
    means: "You put the customer or user first: you listened to them, changed a plan because of them, or fixed something that hurt them. Interviewers want to see that users are real to you.",
    lookFor: ["Who the user was and what they needed", "How you learned about the need", "What you changed, and how users were helped"],
    questions: ["Tell me about a time you changed your plan because of a customer or user.", "Tell me about a time you used customer feedback.", "How do you decide what users really need?"],
    phrases: [p("I talked to users to understand…", "我和用户交流，以了解……"), p("The feedback showed that…", "反馈显示……"), p("I changed the design because users…", "因为用户……，我修改了设计。"), p("It made the experience much smoother.", "这让体验顺畅了很多。"), p("Support tickets went down after that.", "之后客服工单减少了。")],
    words: [w("user need", "what users really want", "用户需求"), w("pain point", "a problem users feel", "痛点"), w("feedback", "what people tell you about your work", "反馈"), w("experience", "how it feels to use something", "体验"), w("advocate", "speak up for someone", "代言／维护")],
    grammar: [BECAUSE, RESULT],
  },
  initiative: {
    art: "stairs", tone: 2,
    means: "You started something useful that nobody asked for: a tool, a process or a fix. Interviewers want to see that you spot problems and act on them.",
    lookFor: ["The problem you noticed", "Why you decided to act", "What you built and who used it"],
    questions: ["Tell me about something you started that nobody asked you to do.", "Tell me about an improvement you suggested.", "When did you see a problem before others did?"],
    phrases: [p("I noticed that we kept…", "我注意到我们总是……"), p("I took the initiative to…", "我主动去……"), p("I built a small tool to…", "我做了一个小工具来……"), p("I shared it, and other teams started using it.", "我分享了它，其他团队也开始使用。"), p("It became part of our process.", "它成了我们流程的一部分。")],
    words: [w("initiative", "starting things on your own", "主动性"), w("spot", "notice", "发现"), w("pitch", "present an idea", "推介／提出"), w("adopt", "start using", "采用"), w("pilot", "a small first try", "试点")],
    grammar: [PAST, RESULT],
  },
  impact_metrics: {
    art: "chart", tone: 3,
    means: "Your work moved a number: revenue, cost, time, errors or users. Interviewers love numbers because they make your impact clear. Use only numbers you really know.",
    lookFor: ["The number before and after", "Your part in moving it", "How it was measured"],
    questions: ["Tell me about work that moved a number: revenue, cost, time or errors.", "What's the biggest impact you've had?", "How do you measure success?"],
    phrases: [p("It reduced … from … to …", "它把……从……降低到……"), p("That saved about … per month.", "这每月节省了大约……"), p("We measured it with…", "我们用……来衡量。"), p("It improved … by … percent.", "它让……提升了……百分比。"), p("The impact was…", "带来的影响是……")],
    words: [w("metric", "a number you track", "指标"), w("baseline", "the number before the change", "基线"), w("reduce", "make smaller", "减少"), w("increase", "make bigger", "增加"), w("roughly", "about, not exact", "大约")],
    grammar: [g("Compare with \"from … to …\" and \"by …\".", "Latency went from 4 seconds to 1 second, a drop of 75 percent."), RESULT],
  },
  feedback: {
    art: "bubbles", tone: 4,
    means: "You gave or received hard feedback and handled it well. Interviewers want to see that you can hear criticism without getting defensive, and give it kindly and clearly.",
    lookFor: ["What the feedback was", "How you reacted or how you delivered it", "What changed afterwards"],
    questions: ["Tell me about a time you received hard feedback. What did you do?", "Tell me about a time you gave someone difficult feedback.", "How do you like to receive feedback?"],
    phrases: [p("At first it was hard to hear, but…", "一开始很难接受，但是……"), p("I asked for specific examples.", "我请对方给出具体例子。"), p("I made a plan to improve…", "我制定了改进……的计划。"), p("I gave the feedback privately and kindly.", "我私下、友善地给出了反馈。"), p("I focused on the work, not the person.", "我关注的是工作，而不是人。")],
    words: [w("constructive", "helpful, meant to improve", "建设性的"), w("defensive", "protecting yourself from criticism", "防御性的"), w("specific", "clear and exact", "具体的"), w("improve", "get better", "改进"), w("follow up", "check again later", "跟进")],
    grammar: [CONTRAST, REFLECT],
  },
  technical_deep_dive: {
    art: "gear", tone: 5,
    means: "A piece of technical work you can explain in detail: the problem, the design, the hard parts and the trade-offs. Interviewers check how deeply you understand your own work.",
    lookFor: ["The problem and why it was hard", "Your design and the alternatives", "Details: data flow, edge cases, what broke"],
    questions: ["Walk me through the technical work you're most proud of.", "What was the hardest technical problem you solved?", "Explain a system you built to a new teammate."],
    phrases: [p("The core problem was…", "核心问题是……"), p("At a high level, it works like this:", "从高层次看，它是这样工作的："), p("The tricky part was…", "棘手的部分是……"), p("We considered …, but chose … because…", "我们考虑过……，但选择了……，因为……"), p("If I built it again, I would…", "如果重新做，我会……")],
    words: [w("architecture", "how the parts of a system fit together", "架构"), w("edge case", "an unusual input or situation", "边界情况"), w("trade-off", "giving up one thing for another", "权衡"), w("bottleneck", "the slowest part", "瓶颈"), w("under the hood", "how it works inside", "底层原理")],
    grammar: [g("Explain how something works in the present tense.", "The service reads from the queue and writes to the database."), BECAUSE],
  },
  system_design: {
    art: "boxes", tone: 6,
    means: "You designed a system and made trade-offs: what you optimized for, what you gave up, and why. Interviewers want clear reasons, not just a list of technologies.",
    lookFor: ["Requirements and constraints", "The main components and how data flows", "The trade-offs and why you chose them"],
    questions: ["Tell me about a system you designed and a trade-off you made.", "How did you design for scale or failure?", "What would you change in that design today?"],
    phrases: [p("The main requirements were…", "主要需求是……"), p("I split it into three services:", "我把它拆成了三个服务："), p("We chose … over … because…", "我们选择了……而不是……，因为……"), p("The trade-off was…", "权衡在于……"), p("To handle failures, we…", "为了处理故障，我们……")],
    words: [w("component", "one part of a system", "组件"), w("latency", "how long a request takes", "延迟"), w("throughput", "how much work per second", "吞吐量"), w("consistency", "all parts see the same data", "一致性"), w("scalable", "works when load grows", "可扩展的")],
    grammar: [g("Use \"we chose X over Y because…\" for each decision.", "We chose Postgres over MongoDB because we needed transactions."), BECAUSE],
  },
  debugging: {
    art: "bug", tone: 1,
    means: "You found and fixed a hard problem: a bug, an outage or a strange behavior. Interviewers want your method: how you narrowed it down, not just the final fix.",
    lookFor: ["The symptom and its impact", "How you narrowed it down step by step", "The root cause, the fix and how you prevented it next time"],
    questions: ["Describe the hardest bug you've fixed.", "Tell me about a production incident you helped resolve.", "How do you debug a problem you can't reproduce?"],
    phrases: [p("Users started seeing…", "用户开始遇到……"), p("I reproduced it by…", "我通过……复现了它。"), p("I narrowed it down to…", "我把问题缩小到……"), p("The root cause turned out to be…", "根本原因原来是……"), p("To prevent it, I added…", "为了防止再发生，我加了……")],
    words: [w("reproduce", "make the bug happen again", "复现"), w("root cause", "the real reason", "根本原因"), w("narrow down", "make the search smaller", "缩小范围"), w("incident", "a production problem", "事故"), w("postmortem", "a review after an incident", "事后复盘")],
    grammar: [PAST, g("Show the order with \"First, … Then, … Finally, …\".", "First, I checked the logs. Then, I compared the two servers. Finally, I found the bad config.")],
  },
  performance: {
    art: "bolt", tone: 2,
    means: "You made something faster or cheaper. Interviewers want how you measured it, found the slow part and proved the change worked.",
    lookFor: ["What was slow and how you measured it", "How you found the bottleneck", "The before and after numbers"],
    questions: ["Tell me about a time you made something much faster.", "Tell me about a time you reduced cost.", "How do you find a performance problem?"],
    phrases: [p("I profiled it and found that…", "我做了性能分析，发现……"), p("Most of the time was spent in…", "大部分时间花在……"), p("I added an index on…", "我在……上加了索引。"), p("It went from … to …", "它从……变成了……"), p("I set up a dashboard to track it.", "我建了一个仪表盘来跟踪它。")],
    words: [w("profile", "measure where time is spent", "性能分析"), w("latency", "how long a request takes", "延迟"), w("cache", "keep data close for fast reuse", "缓存"), w("optimize", "make work better or faster", "优化"), w("p99", "the slowest 1 percent of requests", "99分位")],
    grammar: [g("Compare with \"from … to …\".", "Response time went from 800 milliseconds to 120."), RESULT],
  },
  scaling: {
    art: "boxes", tone: 3,
    means: "You helped a system handle much more traffic or data. Interviewers want where it would have broken, what you changed, and how you tested it.",
    lookFor: ["How much growth, and where it would break", "What you changed: caching, sharding, queues", "How you tested and rolled it out"],
    questions: ["Tell me about a system that had to handle much more traffic or data.", "How did you prepare for a traffic spike?", "What broke first when load grew?"],
    phrases: [p("Traffic was growing fast, and…", "流量增长很快，而且……"), p("The database became the bottleneck.", "数据库成了瓶颈。"), p("We moved the heavy work to a queue.", "我们把繁重的工作移到了队列里。"), p("We load-tested it before the launch.", "我们在上线前做了压力测试。"), p("It handled the peak without issues.", "它平稳地扛住了高峰。")],
    words: [w("scale out", "add more machines", "横向扩展"), w("shard", "split data across databases", "分片"), w("load test", "test with heavy traffic", "压力测试"), w("peak", "the busiest time", "高峰"), w("capacity", "how much a system can handle", "容量")],
    grammar: [BECAUSE, RESULT],
  },
  reliability: {
    art: "shield", tone: 4,
    means: "You made a system fail less often or recover faster. Interviewers want what kept breaking, what you changed, and how you knew it worked.",
    lookFor: ["What kept failing and the impact", "What you changed: alerts, retries, tests, runbooks", "How reliability improved"],
    questions: ["Tell me about a time you made a system more reliable.", "How do you reduce on-call pain?", "Tell me about an outage and what changed after it."],
    phrases: [p("We kept getting paged for…", "我们经常因为……被叫起来处理告警。"), p("I added alerts that catch it early.", "我加了能提前发现问题的告警。"), p("I wrote a runbook so anyone could fix it.", "我写了运维手册，让任何人都能处理。"), p("I added retries with backoff.", "我加了带退避的重试。"), p("Incidents went down after that.", "之后事故减少了。")],
    words: [w("uptime", "time the system works", "可用时间"), w("on-call", "being ready to fix problems", "值班"), w("runbook", "steps to fix a known problem", "运维手册"), w("retry", "try again after a failure", "重试"), w("graceful degradation", "still partly working when something fails", "优雅降级")],
    grammar: [PAST, RESULT],
  },
  migration: {
    art: "boxes", tone: 5,
    means: "You moved a system or data from old to new without breaking things for users. Interviewers want the plan, the risks and how you kept it safe.",
    lookFor: ["Why the migration was needed", "The plan: steps, rollback, testing", "How it went, and what you would change"],
    questions: ["Tell me about a migration you planned or carried out.", "How did you move data without downtime?", "How did you reduce the risk of a big change?"],
    phrases: [p("We needed to move from … to …", "我们需要从……迁移到……"), p("I planned it in small, safe steps.", "我把它规划成小而安全的步骤。"), p("We ran both systems side by side.", "我们让新旧两套系统并行运行。"), p("We had a rollback plan.", "我们准备了回滚方案。"), p("We finished with zero downtime.", "我们在零停机的情况下完成了。")],
    words: [w("migrate", "move to a new system", "迁移"), w("rollback", "go back to the old version", "回滚"), w("downtime", "time the system is not available", "停机时间"), w("backfill", "fill in old data", "回填数据"), w("cut over", "switch to the new system", "切换")],
    grammar: [g("Show the order with \"First, … Then, … Finally, …\".", "First, we copied the data. Then, we sent 10 percent of traffic. Finally, we switched everyone."), PAST],
  },
  security: {
    art: "shield", tone: 6,
    means: "You found or fixed a security risk, or made security easier for others. Interviewers want how you judged the risk and fixed it without blaming anyone.",
    lookFor: ["The risk and who could be affected", "How you fixed it quickly and safely", "What you changed so it doesn't come back"],
    questions: ["Tell me about a security problem you found or fixed.", "How do you balance security and speed?", "Tell me about a time you protected user data."],
    phrases: [p("I noticed that … was exposed.", "我注意到……被暴露了。"), p("I reported it and fixed it the same day.", "我当天就报告并修复了它。"), p("I rotated the keys right away.", "我立刻轮换了密钥。"), p("I added a check so it can't happen again.", "我加了检查，确保不会再发生。"), p("No user data was affected.", "没有用户数据受到影响。")],
    words: [w("vulnerability", "a weakness attackers can use", "漏洞"), w("exposed", "visible to people who shouldn't see it", "被暴露的"), w("rotate keys", "replace secrets with new ones", "轮换密钥"), w("least privilege", "give only the access needed", "最小权限"), w("audit", "a careful check", "审计")],
    grammar: [PAST, BECAUSE],
  },
  data_quality: {
    art: "drops", tone: 1,
    means: "You made data more correct or trustworthy: you found bad data, fixed it and stopped it coming back. Interviewers want how you noticed and how you proved it was fixed.",
    lookFor: ["How you found the bad data", "The impact on users or decisions", "The fix and the checks you added"],
    questions: ["Tell me about a time you found and fixed bad data.", "How do you make sure data is correct?", "Tell me about a time a report was wrong."],
    phrases: [p("The numbers didn't add up.", "这些数字对不上。"), p("I traced it back to…", "我追溯到……"), p("I cleaned up the bad records.", "我清理了错误的记录。"), p("I added validation so it can't happen again.", "我加了校验，确保不会再发生。"), p("Now the team trusts the data.", "现在团队信任这些数据了。")],
    words: [w("validation", "checking that data is correct", "校验"), w("duplicate", "a copy that shouldn't exist", "重复"), w("trace", "follow back to the start", "追踪"), w("pipeline", "steps that move data", "数据管道"), w("accurate", "correct", "准确的")],
    grammar: [PAST, RESULT],
  },
  automation: {
    art: "gear", tone: 2,
    means: "You automated manual work so people could do something more useful. Interviewers want how much time it saved and how you made it reliable.",
    lookFor: ["The manual work and its cost", "What you automated and how", "Time saved, errors avoided"],
    questions: ["Tell me about manual work you automated.", "Tell me about a tool you built for your team.", "How do you decide what to automate?"],
    phrases: [p("We spent hours every week on…", "我们每周要花好几个小时在……上。"), p("I wrote a script that…", "我写了一个脚本来……"), p("It runs automatically every night.", "它每晚自动运行。"), p("It saved the team about … a week.", "它每周为团队节省了大约……"), p("It also removed human errors.", "它也消除了人为错误。")],
    words: [w("automate", "make it run without a person", "自动化"), w("manual", "done by hand", "手动的"), w("script", "a small program for a task", "脚本"), w("schedule", "run at set times", "定时执行"), w("error-prone", "easy to make mistakes", "容易出错的")],
    grammar: [g("Use the present tense for what the tool does now.", "The script checks every server and sends a report."), RESULT],
  },
  code_quality: {
    art: "brackets", tone: 3,
    means: "You made code easier to read, change or test. Interviewers want why it mattered for the team, not just that the code looked nicer.",
    lookFor: ["What made the code hard to work with", "What you changed: tests, refactor, standards", "How it helped the team move faster"],
    questions: ["Tell me about a time you made code easier to change or test.", "How do you handle tech debt?", "Tell me about a refactor you led."],
    phrases: [p("The code was hard to change because…", "这段代码难以修改，因为……"), p("I refactored it step by step.", "我逐步重构了它。"), p("I added tests before changing it.", "修改之前，我先加了测试。"), p("New features became faster to build.", "新功能的开发变快了。"), p("Bugs in that area went down.", "那部分的 bug 减少了。")],
    words: [w("refactor", "improve code without changing behavior", "重构"), w("tech debt", "shortcuts that slow you down later", "技术债"), w("readable", "easy to understand", "可读的"), w("test coverage", "how much code tests check", "测试覆盖率"), w("maintainable", "easy to keep working", "可维护的")],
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
