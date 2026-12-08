import { describe, expect, it } from "vitest";
import { baseDomain, companyKey, inZone, matchCard, movesForward, readDueDate, readEmail, readInterviewTime, readSender, senderMatchesCompany, senderMatchesUrl, trustedSender, type MatchCard } from "./email-intake";

// when every fixture email arrived: thursday, december 3, 2026, 9am pacific
const RECEIVED = new Date("2026-12-03T17:00:00Z");
const email = (from: string, subject: string, body: string) => readEmail({ from, subject, body, receivedAt: RECEIVED });

// one made up email for each stage, written the way companies really send them
const FIXTURES = {
  applied: email("Anduril Recruiting <no-reply@us.greenhouse-mail.io>", "Thank you for applying to Anduril Industries", "Hi Joshua,\n\nThanks for your interest in Anduril! We have received your application for the Software Engineer Intern position and our team will review it shortly.\n\nBest,\nAnduril Talent"),
  oa: email("Shield AI <noreply@hackerrank.com>", "Shield AI invites you to a coding challenge", "Hello Joshua,\n\nAs the next step for the Autonomy Software Intern role, please complete the online assessment below. You have 7 days to complete it.\n\nhttps://www.hackerrank.com/test/abc123\n\nGood luck!"),
  interview: email("Recruiting at Rivian <recruiting@rivian.com>", "Interview invitation - Embedded Software Intern", "Hi Joshua,\n\nWe would like to invite you to a technical interview for the Embedded Software Intern position. Your interview is scheduled for Tuesday, December 8 at 2:00 PM PT over Zoom.\n\nThanks,\nRivian Recruiting"),
  offer: email("Intuitive Careers <careers@intuitive.com>", "Your offer from Intuitive", "Congratulations Joshua! We are pleased to extend an offer for the Robotics Software Intern role this summer. Your offer letter is attached."),
  rejected: email("Northwood Space <no-reply@ashbyhq.com>", "Update on your application to Northwood Space", "Hi Joshua, thank you for applying. Unfortunately, we have decided to move forward with other candidates for this role. We wish you the best in your search."),
};

describe("reading a job email", () => {
  it("reads the stage of each kind of email", () => {
    expect(FIXTURES.applied.stage).toBe("applied");
    expect(FIXTURES.oa.stage).toBe("oa");
    expect(FIXTURES.interview.stage).toBe("interview");
    expect(FIXTURES.offer.stage).toBe("offer");
    // it thanks me for applying too, but a rejection wins
    expect(FIXTURES.rejected.stage).toBe("rejected");
  });

  it("reads the company from the subject, the sender's name or the sender's own site", () => {
    expect(FIXTURES.applied.company).toBe("Anduril Industries");
    expect(FIXTURES.oa.company).toBe("Shield AI");
    expect(FIXTURES.interview.company).toBe("Rivian");
    expect(FIXTURES.offer.company).toBe("Intuitive");
    expect(FIXTURES.rejected.company).toBe("Northwood Space");
    // only an address on the company's own site
    expect(email("recruiting@acmerobotics.com", "Next steps", "We'd like to schedule a call to discuss the internship.").company).toBe("Acmerobotics");
  });

  it("reads the role when the email names it", () => {
    expect(FIXTURES.applied.title).toBe("Software Engineer Intern");
    expect(FIXTURES.interview.title).toBe("Embedded Software Intern");
    expect(email("Acme <jobs@acme.com>", "Acme | Machine Learning Intern - Summer 2027", "Thank you for applying!").title).toBe("Machine Learning Intern");
    // a rejection that names the role as "your interest in the ... position" and only the company in the subject
    const nintendo = email("noreply_hr <noreply_hr@noa.nintendo.com>", "Important information about your application to Nintendo", "Thank you for your interest in the Intern - Software Engineer, Multimedia (NTD) position with Nintendo. After reviewing your application, we've decided to move forward with other candidates.");
    expect(nintendo).toMatchObject({ stage: "rejected", company: "Nintendo", title: "Intern - Software Engineer, Multimedia (NTD)" });
  });

  it("reads the assessment's due date and the interview's time", () => {
    // 7 days from when it came in
    expect(FIXTURES.oa.dueAt?.toISOString()).toBe("2026-12-10T17:00:00.000Z");
    // 2pm pacific is 10pm utc in december
    expect(FIXTURES.interview.interviewAt?.toISOString()).toBe("2026-12-08T22:00:00.000Z");
    expect(FIXTURES.applied.dueAt).toBeNull();
  });

  it("leaves alone mail that is not about one of my applications", () => {
    for (const [from, subject, body] of [
      ["LinkedIn Job Alerts <jobalerts-noreply@linkedin.com>", "New jobs for you: Software Engineer Intern", "30 new jobs match your preferences. Apply now."],
      ["Handshake <noreply@joinhandshake.com>", "Anduril is hiring for 4 roles", "See jobs recommended for you."],
      ["Mom <mom@gmail.com>", "Dinner Sunday?", "Are you coming home this weekend?"],
      ["GitHub <noreply@github.com>", "[resumefit] CI passed", "All checks have passed."],
    ]) {
      const read = email(from as string, subject as string, body as string);
      expect(read.isJob, subject).toBe(false);
      expect(read.stage, subject).toBeNull();
    }
  });

  it("flags a likely job email the rules cannot place, so a model can take a look", () => {
    const read = email("Talent Team <talent@varda.com>", "Quick question about your candidacy", "Hi Joshua, could you confirm your graduation date? Thanks.");
    expect(read.isJob).toBe(true);
    expect(read.stage).toBeNull();
  });
});

describe("dates in emails", () => {
  it("reads written, numbered and relative due dates", () => {
    // the end of december 10, pacific
    expect(readDueDate("Please complete it by December 10.", RECEIVED)?.toISOString()).toBe(inZone(2026, 11, 10, 23, 59).toISOString());
    expect(readDueDate("The assessment is due 12/12/2026.", RECEIVED)?.toISOString()).toBe(inZone(2026, 11, 12, 23, 59).toISOString());
    expect(readDueDate("The link expires in 72 hours.", RECEIVED)?.toISOString()).toBe("2026-12-06T17:00:00.000Z");
    // a month already gone by this year means next year
    expect(readDueDate("Complete it before January 5", RECEIVED)?.toISOString()).toBe(inZone(2027, 0, 5, 23, 59).toISOString());
    expect(readDueDate("Take your time.", RECEIVED)).toBeNull();
  });

  it("only reads an interview time when the day and the clock time are both there", () => {
    expect(readInterviewTime("We'll talk on 12/9 at 10am ET.", RECEIVED)?.toISOString()).toBe("2026-12-09T15:00:00.000Z");
    expect(readInterviewTime("Please pick a time that works: https://calendly.com/acme", RECEIVED)).toBeNull();
    expect(readInterviewTime("Thanks for meeting on December 1 at 3pm.", RECEIVED)).toBeNull();
  });
});

describe("matching an email to a card", () => {
  const card = (id: string, title: string, company: string, hoursAgo = 1): MatchCard => ({ id, title, company, url: null, status: "applied", updatedAt: new Date(RECEIVED.getTime() - hoursAgo * 3_600_000) });
  const cards = [card("a1", "Software Engineer Intern", "Anduril Industries, Inc.", 5), card("a2", "Embedded Software Intern", "Anduril", 2), card("r1", "Embedded Software Intern", "Rivian")];

  it("is sure when one card fits", () => {
    expect(matchCard({ company: "Rivian", title: null }, cards)).toMatchObject({ card: { id: "r1" }, sure: true });
    expect(matchCard({ company: "Anduril", title: "Software Engineer Intern" }, cards)).toMatchObject({ card: { id: "a1" }, sure: true });
  });

  it("guesses but is not sure with several cards at the company and no role named", () => {
    expect(matchCard({ company: "Anduril", title: null }, cards)).toMatchObject({ card: { id: "a2" }, sure: false, candidates: 2 });
    // two cards at one company, the role in the email picks the right one even when the other was touched more recently
    const two = [card("n1", "Intern - Software Engineer, Multimedia (NTD)", "Nintendo", 48), card("n2", "Intern - IT Platform Engineer", "Nintendo", 1)];
    expect(matchCard({ company: "Nintendo", title: "Intern - Software Engineer, Multimedia (NTD)" }, two)).toMatchObject({ card: { id: "n1" }, sure: true });
  });

  it("finds nothing at a company with no card", () => {
    expect(matchCard({ company: "Varda", title: "Flight Software Intern" }, cards)).toEqual({ card: null, sure: false, candidates: 0 });
    expect(companyKey("Anduril Industries, Inc.")).toBe("anduril");
  });
});

describe("which way a card may move", () => {
  it("only moves forward, and a rejection can come from anywhere", () => {
    expect(movesForward("applied", "oa")).toBe(true);
    expect(movesForward("interview", "applied")).toBe(false);
    expect(movesForward("interview", "rejected")).toBe(true);
    expect(movesForward("rejected", "interview")).toBe(false);
    expect(movesForward("saved", "applied")).toBe(true);
  });

  it("splits a sender into its name and site", () => {
    expect(readSender('"Acme Recruiting" <Jobs@Acme.com>')).toEqual({ name: "Acme Recruiting", domain: "acme.com" });
    expect(readSender("jobs@acme.com")).toEqual({ name: "", domain: "acme.com" });
  });
});

describe("which senders may act on their own", () => {
  it("boils an address down to the site it belongs to", () => {
    expect(baseDomain("careers.rivian.com")).toBe("rivian.com");
    expect(baseDomain("mail.acme.co.uk")).toBe("acme.co.uk");
    expect(baseDomain("shield.ai")).toBe("shield.ai");
  });

  it("trusts job systems and assessment sites for any card", () => {
    expect(trustedSender("us.greenhouse-mail.io", null, "Anduril")).toBe(true);
    expect(trustedSender("hackerrank.com", { company: "Shield AI", url: null }, null)).toBe(true);
    expect(trustedSender("myworkdayjobs.com", null, null)).toBe(true);
  });

  it("trusts a company's own site, and nothing that only looks close", () => {
    expect(senderMatchesCompany("rivian.com", "Rivian")).toBe(true);
    expect(senderMatchesCompany("careers.intuitive.com", "Intuitive Surgical")).toBe(true);
    expect(senderMatchesCompany("shield.ai", "Shield AI")).toBe(true);
    expect(senderMatchesCompany("stripe-careers.net", "Stripe")).toBe(false);
    expect(senderMatchesCompany("evil.com", "Stripe")).toBe(false);
    expect(senderMatchesCompany("gmail.com", "Gmail")).toBe(false);
    expect(senderMatchesCompany("ge.com", "GE")).toBe(true);
    // a short first word is not enough on its own
    expect(senderMatchesCompany("big.com", "Big Robotics Co")).toBe(false);
  });

  it("trusts the site of the card's posting link", () => {
    expect(senderMatchesUrl("hr.initech-careers.com", "https://jobs.initech-careers.com/42")).toBe(true);
    expect(senderMatchesUrl("evil.com", "https://jobs.initech-careers.com/42")).toBe(false);
    expect(senderMatchesUrl("evil.com", "not a link")).toBe(false);
    expect(trustedSender("evil.com", { company: "Stripe", url: "https://stripe.com/jobs/1" }, "Stripe")).toBe(false);
    expect(trustedSender("stripe.com", { company: "Stripe", url: null }, "Stripe")).toBe(true);
  });
});
