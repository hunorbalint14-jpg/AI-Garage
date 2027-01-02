// Answers to "How did you hear about us?" on the garage sign-up page, stored in
// organizations.heard_from. Renaming a key loses the answers already saved.
export const HEARD_FROM = {
  visit: "A visit from AI Garage",
  garage: "Another garage",
  search: "Web search",
  facebook: "Facebook",
  other: "Something else",
} as const;

export type HeardFrom = keyof typeof HEARD_FROM;
