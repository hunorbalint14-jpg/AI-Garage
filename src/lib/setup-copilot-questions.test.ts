import { describe, expect, it } from "vitest";
import { BRANCH_QUESTION_IDS, QUESTION_IDS, SETUP_QUESTION_IDS, answerText, customQuestion, fillQuestion, getQuestion, questionAsToolText } from "./setup-copilot-questions";
import { SPECIALISM_OPTIONS, TONE_OPTIONS } from "./ai-profile-shared";

describe("setup copilot question bank", () => {
  it("every question has a prompt and distinct choices", () => {
    for (const id of QUESTION_IDS) {
      const q = getQuestion(id)!;
      expect(q.prompt.length).toBeGreaterThan(5);
      expect(q.choices.length).toBeGreaterThan(0);
      const labels = q.choices.map((c) => c.label);
      expect(new Set(labels).size).toBe(labels.length);
    }
  });

  it("reuses the onboarding form's option sets for the AI profile", () => {
    expect(getQuestion("specialisms")!.choices.map((c) => c.label)).toEqual(SPECIALISM_OPTIONS);
    expect(getQuestion("tone")!.choices.map((c) => c.label)).toEqual(TONE_OPTIONS);
  });

  it("offers Not sure, with help, where a wrong answer would print on invoices", () => {
    for (const id of ["business_structure", "vat_status"]) {
      const q = getQuestion(id)!;
      expect(q.choices.some((c) => c.label === "Not sure")).toBe(true);
      expect(q.help).toBeTruthy();
    }
    expect(getQuestion("vat_status")!.help).toContain("£90,000");
  });

  it("looks up LLPs but not ordinary partnerships", () => {
    const meaning = (label: string) => getQuestion("business_structure")!.choices.find((c) => c.label === label)?.meaning;
    expect(meaning("Partnership")).toContain("don't ask company_name");
    expect(meaning("Limited liability partnership (LLP)")).toMatch(/^business_structure partnership;.*look it up/);
  });

  it("unknown ids return null", () => {
    expect(getQuestion("nope")).toBeNull();
    expect(getQuestion("toString")).toBeNull();
  });

  it("tells the model what each choice means", () => {
    const text = questionAsToolText(getQuestion("mot")!);
    expect(text).toContain("mot_subcontracted true");
    expect(text).toContain("wait for their reply");
  });

  it("validates custom questions", () => {
    expect(customQuestion({ prompt: "Which day?", choices: ["Fri"] })).toHaveProperty("error");
    expect(customQuestion({ prompt: "", choices: ["a", "b"] })).toHaveProperty("error");
    expect(customQuestion({ prompt: "Which day?", choices: ["a", "b", "c", "d", "e", "f", "g"] })).toHaveProperty("error");
    const ok = customQuestion({ prompt: "Which day do you close early?", mode: "single", choices: ["Friday", "Friday", "Saturday"] });
    expect("question" in ok && ok.question.choices.map((c) => c.label)).toEqual(["Friday", "Saturday"]);
  });

  it("joins multi-select answers", () => {
    expect(answerText({ mode: "multi" }, ["MOT", "Brakes"])).toBe("MOT, Brakes");
    expect(answerText({ mode: "single" }, ["2"])).toBe("2");
  });

  it("offers a 20% deposit as a tap", () => {
    expect(getQuestion("quote_deposit")!.choices.find((c) => c.label === "20%")?.meaning).toBe("deposit_pct 20");
  });

  it("keeps the later-branch questions out of first-login setup, and gives them real names", () => {
    expect(SETUP_QUESTION_IDS.some((id) => id.startsWith("branch_"))).toBe(false);
    for (const id of BRANCH_QUESTION_IDS) {
      const q = fillQuestion(getQuestion(id)!, { main: "Leeds $& Co", branch: "York" });
      expect(JSON.stringify(q)).not.toMatch(/\{(main|branch)\}/);
    }
    const hours = fillQuestion(getQuestion("branch_hours")!, { main: "Leeds $& Co", branch: "York" });
    expect(hours.prompt).toBe("When is York open?");
    expect(hours.choices[0].label).toBe("Same as Leeds $& Co");
  });
});
