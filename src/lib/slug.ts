const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,28}[a-z0-9])?$/;

const RESERVED_SLUGS = new Set([
  "www",
  "app",
  "api",
  "admin",
  "auth",
  "staff",
  "login",
  "signup",
  "dashboard",
  "settings",
  "support",
  "help",
  "blog",
  "docs",
  "status",
  "mail",
  "ftp",
  "test",
  "dev",
  "staging",
  "prod",
  "production",
  "garage-ai",
]);

/** Web address made from a business or branch name. */
export function slugifyName(name: string): string {
  return name
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "")
    .slice(0, 30)
    .replace(/-+$/, "");
}

export function validateSlug(input: string): string | null {
  const slug = input.trim().toLowerCase();
  if (!slug) return "Choose a web address.";
  if (slug.length < 3) return "Your web address must be at least 3 characters.";
  if (slug.length > 30) return "Your web address must be 30 characters or less.";
  if (!SLUG_RE.test(slug)) {
    return "Use lowercase letters, numbers, and hyphens. Must start and end with a letter or number.";
  }
  if (RESERVED_SLUGS.has(slug)) return "That web address is not available.";
  return null;
}
