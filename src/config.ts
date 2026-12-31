import { existsSync, readFileSync } from "node:fs";
import { z } from "zod";

const text = z.string().min(1);

const Env = z.object({
  GITHUB_APP_ID: text,
  GITHUB_PRIVATE_KEY_PATH: text,
  GITHUB_WEBHOOK_SECRET: text,
  GITHUB_API_URL: z.string().default("https://api.github.com"),
  LLM_API_KEY: text,
  LLM_BASE_URL: z.string().default("https://openrouter.ai/api/v1"),
  LLM_MODEL: z.string().default("nvidia/nemotron-3-ultra-550b-a55b:free"),
  DASHBOARD_TOKEN: z.string().optional(),
  GITHUB_APP_SLUG: z.string().regex(/^[a-z0-9-]+$/).optional(),
  DATABASE_PATH: z.string().default("reviews.db"),
  HOST: z.string().default("127.0.0.1"),
  PORT: z.coerce.number().default(3000),
});

/** Reads .env and the environment. An empty value counts as missing. */
function readEnv() {
  if (existsSync(".env")) process.loadEnvFile(".env");
  return Object.fromEntries(Object.entries(process.env).filter(([, value]) => value !== ""));
}

function parse<T>(schema: z.ZodType<T>): T {
  const result = schema.safeParse(readEnv());
  if (result.success) return result.data;
  const names = result.error.issues.map((issue) => issue.path.join(".")).join(", ");
  throw new Error(`Missing or invalid settings: ${names}. See .env.example.`);
}

export function loadConfig() {
  const env = parse(Env);
  return { ...env, privateKey: readFileSync(env.GITHUB_PRIVATE_KEY_PATH, "utf8") };
}

/** The benchmark only talks to the AI provider, so it needs no GitHub settings. */
export const loadLlmConfig = () => parse(Env.pick({ LLM_API_KEY: true, LLM_BASE_URL: true, LLM_MODEL: true }));
